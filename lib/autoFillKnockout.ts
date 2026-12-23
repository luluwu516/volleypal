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
 * Only EMPTY slots are filled, side by side: a team an admin set by hand is
 * never overwritten, and the other side still fills. Running it again
 * changes nothing, so it can run after every status change without caring
 * which match finished.
 *
 * planKnockoutFills() is the pure rule (unit-tested); advanceBracket() reads
 * the DB, runs it and writes the result.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { groupStandings } from "./ranking-helpers";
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

/** A stored source, or null if it doesn't validate (never guess a team). */
function parseSource(v: unknown): Source | null {
  const r = SourceSchema.safeParse(v);
  return r.success ? r.data : null;
}

/**
 * Fill whatever the current results allow. Best-effort: errors are logged
 * and swallowed so the status update that triggered it still succeeds.
 */
export async function advanceBracket(db: SupabaseClient, tournamentId: string): Promise<void> {
  try {
    const { data, error } = await db
      .from("matches")
      .select(
        "id, stage, group_label, tier, round, slot, status, team_a_id, team_b_id, team_a_from, team_b_from, referee_team_id, referee_from, winner_team_id",
      )
      .eq("tournament_id", tournamentId);
    if (error) throw error;
    const matches: FillMatch[] = (data ?? []).map((m) => ({
      ...(m as FillMatch),
      team_a_from: parseSource(m.team_a_from),
      team_b_from: parseSource(m.team_b_from),
      referee_from: parseSource(m.referee_from),
    }));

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
      // One write per side, each conditional on the side still being empty,
      // so a manual change made since we read can't be clobbered.
      if (u.team_a_id) {
        const { error: e } = await db
          .from("matches")
          .update({ team_a_id: u.team_a_id })
          .eq("id", u.id)
          .is("team_a_id", null);
        if (e) throw e;
      }
      if (u.team_b_id) {
        const { error: e } = await db
          .from("matches")
          .update({ team_b_id: u.team_b_id })
          .eq("id", u.id)
          .is("team_b_id", null);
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
