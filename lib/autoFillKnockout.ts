/**
 * Advance the knockout as results come in (D20).
 *
 * One rule for every format, instead of v1's branch per kind of match
 * (which also identified matches by comparing stored label strings):
 *
 *   A knockout slot whose team is still empty is filled from its source —
 *     group_rank      → once every group match is finished or canceled,
 *                       from that group's standings
 *     winner / loser  → once the referenced match is finished with a winner
 *
 * The referee (referee_from, planned by the scheduler — D13) fills by the
 * same rule.
 *
 * Only EMPTY slots are filled, side by side, and running it again changes
 * nothing, so it can run after every status change without caring which
 * match changed.
 *
 * Manual assignment: an admin who picks (or clears) a team or referee by hand
 * also sets that slot's source (team_a_from / team_b_from / referee_from) to
 * null. A slot without a source is never filled here and never cleared by
 * planUnfills(), so the admin's choice sticks.
 *
 * Taking a result back (finished → live / pending, or a canceled match put
 * back on the schedule): planUnfills() lists the slots filled from it, which
 * are cleared and filled again once the result is in. See planUnfills().
 *
 * planKnockoutFills() / planUnfills() are the pure rules (unit-tested);
 * advanceBracket() / applyUnfills() read and write the DB.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { groupStandings } from "./ranking-helpers";
import { matchLabel } from "./matchLabels";
import { tieOrdersOf } from "./tieOrders";
import { SourceSchema, type KnockoutRound, type Source, type Tier } from "./tournamentFormat";
import type { Match, MatchSet, MatchStage, MatchStatus } from "./db/types";

export interface FillMatch {
  id: string;
  stage: MatchStage;
  group_label: string | null;
  tier: Tier | null;
  round: KnockoutRound | null;
  slot: number;
  status: MatchStatus;
  team_a_id: string | null;
  team_b_id: string | null;
  team_a_from: Source | null;
  team_b_from: Source | null;
  referee_team_id: string | null;
  referee_from: Source | null;
  winner_team_id: string | null;
}

/** Only the fields that change are present. */
export interface FillUpdate {
  id: string;
  team_a_id?: string;
  team_b_id?: string;
  referee_team_id?: string;
}

/**
 * Every group match is finished or canceled. A canceled match doesn't count
 * toward standings (ranking-helpers) and mustn't hold the knockout up either.
 */
export function groupStageComplete(matches: Pick<FillMatch, "stage" | "status">[]): boolean {
  const group = matches.filter((m) => m.stage === "group");
  return group.length > 0 && group.every((m) => m.status === "finished" || m.status === "canceled");
}

/**
 * @param standings each group's team ids, best first; null at a place an
 *   undecided tie holds (D24 step 6), which stays empty until the organizer
 *   records the order. Ignored until the group stage is complete — checked
 *   here rather than trusted to the caller, since provisional standings
 *   would fill semis with whoever happens to lead mid-stage.
 */
export function planKnockoutFills(
  matches: FillMatch[],
  standings: Record<string, (string | null)[]> | null,
): FillUpdate[] {
  if (!groupStageComplete(matches)) standings = null;
  const knockout = matches.filter((m) => m.stage === "knockout");
  const at = new Map(knockout.map((m) => [`${m.tier}/${m.round}/${m.slot}`, m]));

  const resolve = (from: Source | null): string | null => {
    if (!from) return null;
    if (from.type === "group_rank") {
      return standings?.[from.group]?.[from.rank - 1] ?? null;
    }
    const src = at.get(`${from.tier}/${from.round}/${from.slot}`);
    if (!src || src.status !== "finished" || !src.winner_team_id) return null;
    if (!src.team_a_id || !src.team_b_id) return null;
    if (from.type === "winner") return src.winner_team_id;
    return src.winner_team_id === src.team_a_id ? src.team_b_id : src.team_a_id;
  };

  const updates: FillUpdate[] = [];
  for (const m of knockout) {
    const u: FillUpdate = { id: m.id };
    if (!m.team_a_id) {
      const id = resolve(m.team_a_from);
      if (id) u.team_a_id = id;
    }
    if (!m.team_b_id) {
      const id = resolve(m.team_b_from);
      if (id) u.team_b_id = id;
    }
    // D13: the planned referee fills the same way. A referee an admin set or
    // cleared by hand has referee_from nulled (referee route), so it's never
    // refilled here.
    if (!m.referee_team_id) {
      const id = resolve(m.referee_from);
      if (id) u.referee_team_id = id;
    }
    if (u.team_a_id || u.team_b_id || u.referee_team_id) updates.push(u);
  }
  return updates;
}

/** Which fields of one match to clear back to null. */
export interface UnfillClear {
  id: string;
  team_a?: true;
  team_b?: true;
  referee?: true;
}

export interface UnfillPlan {
  clears: UnfillClear[];
  /** Started matches that took a team (not just a referee) from the changed match. */
  blocked: FillMatch[];
}

/**
 * The slots filled from `changedId`'s result, for when that result is taken
 * back: the match leaves finished (reopened to fix a score), its winner
 * changes, or a canceled match is restored. autoFill only fills EMPTY slots,
 * so without this a reopened semi that ends with the other winner would leave
 * the old winner in the final.
 *
 * Depends on the changed match:
 *   knockout → a winner / loser source naming its position;
 *   group    → a group_rank source of the same group (its standings may
 *              change; other groups' can't).
 * Team slots and the referee alike. A slot with no source (assigned or
 * cleared by hand) never depends on anything. Only slots that hold a team
 * matter.
 *
 * Not started (pending, canceled) → cleared. Live or finished → blocked if a
 * TEAM came from the change: the caller refuses it rather than rewrite a
 * match being played. If only its referee did, it is neither blocked nor
 * cleared: that referee is already officiating, and blocking would stop the
 * organizer fixing a score (e.g. a silver semi whose loser referees the live
 * gold final).
 *
 * Not transitive: a cleared match hasn't started, so nothing was filled from
 * its result.
 */
export function planUnfills(matches: FillMatch[], changedId: string): UnfillPlan {
  const changed = matches.find((m) => m.id === changedId);
  if (!changed) return { clears: [], blocked: [] };
  const dependsOn = (from: Source | null): boolean => {
    if (!from) return false;
    if (changed.stage === "group") {
      return from.type === "group_rank" && from.group === changed.group_label;
    }
    return (
      from.type !== "group_rank" &&
      from.tier === changed.tier &&
      from.round === changed.round &&
      from.slot === changed.slot
    );
  };

  const clears: UnfillClear[] = [];
  const blocked: FillMatch[] = [];
  for (const m of matches) {
    if (m.stage !== "knockout" || m.id === changedId) continue;
    const c: UnfillClear = { id: m.id };
    if (m.team_a_id && dependsOn(m.team_a_from)) c.team_a = true;
    if (m.team_b_id && dependsOn(m.team_b_from)) c.team_b = true;
    const started = m.status === "live" || m.status === "finished";
    if (started) {
      // Its referee is already officiating (or done); swapping them now is
      // pointless, so a referee-only dependency neither blocks nor clears.
      if (c.team_a || c.team_b) blocked.push(m);
      continue;
    }
    if (m.referee_team_id && dependsOn(m.referee_from)) c.referee = true;
    if (c.team_a || c.team_b || c.referee) clears.push(c);
  }
  return { clears, blocked };
}

/** A stored source, or null if it doesn't validate (never guess a team). */
function parseSource(v: unknown): Source | null {
  const r = SourceSchema.safeParse(v);
  return r.success ? r.data : null;
}

/**
 * Fill whatever the current results allow. Best-effort: errors are logged
 * and swallowed so the status update that triggered it still succeeds.
 */
/** Every match of the tournament, in the shape the planners take. Throws on error. */
export async function readFillMatches(db: SupabaseClient, tournamentId: string): Promise<FillMatch[]> {
  const { data, error } = await db
    .from("matches")
    .select(
      "id, stage, group_label, tier, round, slot, status, team_a_id, team_b_id, team_a_from, team_b_from, referee_team_id, referee_from, winner_team_id",
    )
    .eq("tournament_id", tournamentId);
  if (error) throw error;
  return (data ?? []).map((m) => ({
    ...(m as FillMatch),
    team_a_from: parseSource(m.team_a_from),
    team_b_from: parseSource(m.team_b_from),
    referee_from: parseSource(m.referee_from),
  }));
}

/**
 * Write planUnfills()'s clears. Each field is its own write, conditional on
 * the match still not having started and the slot still having a source, so
 * a match that went live, or a team an admin set by hand, since we read is
 * left alone. Throws on error.
 *
 * Known gap, accepted: one phone finishes a match while another reopens it.
 * If the finish's advanceBracket() read the match as finished before the
 * reopen and writes after this clear, the old result is filled back in.
 * Closing it needs the read and the writes in one transaction (an RPC); the
 * window is a few hundred milliseconds of two phones disagreeing about the
 * same match.
 */
export async function applyUnfills(db: SupabaseClient, clears: UnfillClear[]): Promise<void> {
  const fields = [
    ["team_a", "team_a_id", "team_a_from"],
    ["team_b", "team_b_id", "team_b_from"],
    ["referee", "referee_team_id", "referee_from"],
  ] as const;
  for (const c of clears) {
    for (const [flag, idCol, fromCol] of fields) {
      if (!c[flag]) continue;
      const { error } = await db
        .from("matches")
        .update({ [idCol]: null })
        .eq("id", c.id)
        .in("status", ["pending", "canceled"])
        .not(fromCol, "is", null);
      if (error) throw error;
    }
  }
}

export async function advanceBracket(db: SupabaseClient, tournamentId: string): Promise<void> {
  try {
    const matches = await readFillMatches(db, tournamentId);

    let standings: Record<string, (string | null)[]> | null = null;
    if (groupStageComplete(matches)) {
      const { data: t, error: tErr } = await db
        .from("tournaments")
        .select("tie_orders")
        .eq("id", tournamentId)
        .maybeSingle();
      if (tErr) throw tErr;
      const groupIds = matches.filter((m) => m.stage === "group").map((m) => m.id);
      const { data: sets, error: sErr } = await db
        .from("match_sets")
        .select("*")
        .in("match_id", groupIds);
      if (sErr) throw sErr;
      standings = groupStandings(matches as unknown as Match[], (sets ?? []) as MatchSet[], {
        tieOrders: tieOrdersOf(t),
      });
    }

    for (const u of planKnockoutFills(matches, standings)) {
      // One write per side, each conditional on the side still being empty
      // and still having a source, so a manual change made since we read
      // (a team picked, or the slot cleared by hand) can't be clobbered.
      if (u.team_a_id) {
        const { error: e } = await db
          .from("matches")
          .update({ team_a_id: u.team_a_id })
          .eq("id", u.id)
          .is("team_a_id", null)
          .not("team_a_from", "is", null);
        if (e) throw e;
      }
      if (u.team_b_id) {
        const { error: e } = await db
          .from("matches")
          .update({ team_b_id: u.team_b_id })
          .eq("id", u.id)
          .is("team_b_id", null)
          .not("team_b_from", "is", null);
        if (e) throw e;
      }
      if (u.referee_team_id) {
        // Also conditional on referee_from: the referee route nulls it on a
        // manual change, including "cleared to 現場協調" (referee_team_id null).
        const { error: e } = await db
          .from("matches")
          .update({ referee_team_id: u.referee_team_id })
          .eq("id", u.id)
          .is("referee_team_id", null)
          .not("referee_from", "is", null);
        if (e) throw e;
      }
    }
  } catch (err) {
    console.error("advanceBracket failed", err);
  }
}

/** The 409 text when planUnfills() found next-round matches already started. */
export function unfillBlockedMessage(blocked: Pick<FillMatch, "stage" | "group_label" | "tier" | "round" | "slot">[]): string {
  const names = blocked.map((m) => `「${matchLabel(m)}」`).join("、");
  return `下一輪的${names}已開打或已結束，它的隊伍或裁判是依這場的結果排的，所以不能再改這場的狀態或勝負。`;
}
