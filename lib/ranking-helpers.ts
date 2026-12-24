import type { Match, MatchSet } from "./db/types";
import type { GroupRecordPlace, MatchResult, RankOptions, StandingRow, TieOrder } from "./ranking";
import { buildStandings, placementsByGroupRecord } from "./ranking";
import { TIERS, deriveFormat, type Format, type Tier, type TierOption } from "./tournamentFormat";

/**
 * Turn DB matches + sets into the MatchResult shape expected by
 * buildStandings. Only finished matches count toward standings.
 */
export function matchesToResults(
  matches: Match[],
  sets: MatchSet[],
): MatchResult[] {
  const setsByMatch = new Map<string, MatchSet[]>();
  for (const s of sets) {
    const list = setsByMatch.get(s.match_id) ?? [];
    list.push(s);
    setsByMatch.set(s.match_id, list);
  }
  const results: MatchResult[] = [];
  for (const m of matches) {
    if (m.status !== "finished") continue;
    if (!m.team_a_id || !m.team_b_id || !m.winner_team_id) continue;
    const matchSets = (setsByMatch.get(m.id) ?? []).sort(
      (a, b) => a.set_no - b.set_no,
    );
    results.push({
      teamAId: m.team_a_id,
      teamBId: m.team_b_id,
      winnerTeamId: m.winner_team_id,
      sets: matchSets.map((s) => ({ scoreA: s.score_a, scoreB: s.score_b })),
    });
  }
  return results;
}

/** Every match of the group is finished or canceled. */
function groupDone(matches: Match[], group: string): boolean {
  const ms = matches.filter((m) => m.stage === "group" && m.group_label === group);
  return ms.length > 0 && ms.every((m) => m.status === "finished" || m.status === "canceled");
}

/**
 * One group's standings (D24). Tie marks only once the group's matches are
 * all over: mid-stage, teams that haven't played yet are "level on
 * everything", which isn't a tie anyone needs to decide.
 */
export function standingsForGroup(
  matches: Match[],
  sets: MatchSet[],
  group: string,
  teamIds: string[],
  opts: RankOptions = {},
): StandingRow[] {
  const groupMatches = matches.filter(
    (m) => m.stage === "group" && m.group_label === group,
  );
  const rows = buildStandings(teamIds, matchesToResults(groupMatches, sets), opts);
  return groupDone(matches, group) ? rows : rows.map((r) => ({ ...r, tie: null }));
}

/** Each group's teams, as seen in its group matches. Keyed "A" … "D". */
export function groupTeamIds(matches: Match[]): Record<string, string[]> {
  const out: Record<string, Set<string>> = {};
  for (const m of matches) {
    if (m.stage !== "group" || !m.group_label) continue;
    const set = (out[m.group_label] ??= new Set());
    if (m.team_a_id) set.add(m.team_a_id);
    if (m.team_b_id) set.add(m.team_b_id);
  }
  return Object.fromEntries(
    Object.keys(out).sort().map((g) => [g, [...out[g]]]),
  );
}

/**
 * Every group's standings as team ids, best first — what autoFill reads
 * group_rank sources from. A place held by a tie the organizer hasn't
 * decided yet is null, so autoFill leaves that slot empty instead of
 * guessing; it fills once the order is saved.
 */
export function groupStandings(
  matches: Match[],
  sets: MatchSet[],
  opts: RankOptions = {},
): Record<string, (string | null)[]> {
  const out: Record<string, (string | null)[]> = {};
  for (const [g, ids] of Object.entries(groupTeamIds(matches))) {
    out[g] = standingsForGroup(matches, sets, g, ids, opts).map((s) =>
      s.tie && !s.tie.decided ? null : s.teamId,
    );
  }
  return out;
}

/**
 * The format the generated schedule actually has, read off its matches: the
 * groups from the group matches, and which tiers play (and whether they have
 * a third-place match) from the knockout rows. Used for display, instead of
 * the settings, because settings changed after generation don't change the
 * schedule. A canceled third-place match still counts as part of the format.
 * Null when the matches don't make a format (no schedule yet).
 */
export function formatOfSchedule(matches: Match[]): Format | null {
  const groups = Object.values(groupTeamIds(matches));
  if (groups.length === 0) return null;
  const size = groups[0].length;
  const perRound = (groups.length * size * (size - 1)) / 2;
  const groupCount = matches.filter((m) => m.stage === "group").length;
  const knockout = matches.filter((m) => m.stage === "knockout");
  const tierOptions: TierOption[] = TIERS.map((tier: Tier) => ({
    tier,
    play: knockout.some((m) => m.tier === tier),
    third_place: knockout.some((m) => m.tier === tier && m.round === "third_place"),
  }));
  try {
    return deriveFormat({
      numTeams: groups.length * size,
      numGroups: groups.length,
      groupRounds: perRound > 0 && groupCount > perRound ? 2 : 1,
      tierOptions,
    });
  } catch {
    return null;
  }
}

export interface PlacementBand {
  /** The unplayed tier, or null for the ranks below bronze. */
  tier: Tier | null;
  places: [number, number];
  /** Teams with their places; null until the group stage is over, and while
   *  an undecided in-group tie touches the band's ranks. */
  rows: GroupRecordPlace[] | null;
  /** Rows are held back for an undecided in-group tie, not for matches. */
  waitingForTie: boolean;
}

/**
 * Places decided by group record (D12, D19): every tier that isn't played,
 * then the ranks below bronze. Listed only once every group match is
 * finished or canceled — mid-stage standings would announce wrong places.
 *
 * Also held back while a group has an undecided tie (D24 step 6) on any of
 * the band's ranks: until the organizer decides, that group's order there is
 * a placeholder (team id), so the band would announce a team that may turn
 * out to be the group's winner. Its cross-group ties aren't asked about yet
 * either (tiesToDecide reads these rows); they appear once the group's is
 * decided.
 */
export function placementBands(
  matches: Match[],
  sets: MatchSet[],
  opts: RankOptions = {},
): PlacementBand[] {
  const format = formatOfSchedule(matches);
  if (!format) return [];
  const bands: { tier: Tier | null; ranks: [number, number]; places: [number, number] }[] = [
    ...format.tiers.filter((t) => !t.played).map((t) => ({ tier: t.tier, ranks: t.ranks, places: t.places })),
    ...(format.unbracketed ? [{ tier: null, ...format.unbracketed }] : []),
  ];
  if (bands.length === 0) return [];

  const group = matches.filter((m) => m.stage === "group");
  const done = group.every((m) => m.status === "finished" || m.status === "canceled");
  const byGroup: Record<string, StandingRow[]> = {};
  if (done) {
    for (const [g, ids] of Object.entries(groupTeamIds(matches))) {
      byGroup[g] = standingsForGroup(matches, sets, g, ids, opts);
    }
  }
  return bands.map((b) => {
    const waitingForTie =
      done &&
      Object.values(byGroup).some((rows) =>
        rows.slice(b.ranks[0] - 1, b.ranks[1]).some((r) => r.tie && !r.tie.decided),
      );
    return {
      tier: b.tier,
      places: b.places,
      rows: done && !waitingForTie ? placementsByGroupRecord(byGroup, b.ranks, b.places[0], opts) : null,
      waitingForTie,
    };
  });
}

export interface Placement {
  /** Inclusive; [3, 4] = tied for 3rd (no third-place match was played). */
  places: [number, number];
  teamIds: string[];
}

/**
 * Final places decided so far, best first: each played tier from its final
 * (and third-place match, or the semifinal losers tied when there was none
 * or it was canceled), then the places decided by group record
 * (placementBands). A tier whose final isn't finished lists nothing yet.
 * Used by the archive viewer (D5) for 「最終名次」.
 */
export function finalPlacements(
  matches: Match[],
  sets: MatchSet[],
  opts: RankOptions = {},
): Placement[] {
  const format = formatOfSchedule(matches);
  if (!format) return [];
  const at = (tier: Tier, round: Match["round"], slot = 1) =>
    matches.find((m) => m.stage === "knockout" && m.tier === tier && m.round === round && m.slot === slot);
  // Not a type guard on purpose: a false answer mustn't narrow a Match away.
  const decided = (m: Match | undefined): boolean =>
    m?.status === "finished" && Boolean(m.winner_team_id && m.team_a_id && m.team_b_id);
  const loser = (m: Match) => (m.winner_team_id === m.team_a_id ? m.team_b_id : m.team_a_id) as string;

  const out: Placement[] = [];
  for (const t of format.tiers) {
    if (!t.played) continue;
    const p = t.places[0];
    const final = at(t.tier, "final");
    if (!final || !decided(final)) continue;
    out.push({ places: [p, p], teamIds: [final.winner_team_id as string] });
    out.push({ places: [p + 1, p + 1], teamIds: [loser(final)] });
    if (t.size !== 4) continue;
    const third = at(t.tier, "third_place");
    if (third && decided(third)) {
      out.push({ places: [p + 2, p + 2], teamIds: [third.winner_team_id as string] });
      out.push({ places: [p + 3, p + 3], teamIds: [loser(third)] });
    } else if (!third || third.status === "canceled") {
      const semis = [at(t.tier, "semifinal", 1), at(t.tier, "semifinal", 2)];
      if (semis.every(decided)) {
        out.push({ places: [p + 2, p + 3], teamIds: (semis as Match[]).map(loser) });
      }
    }
  }
  for (const band of placementBands(matches, sets, opts)) {
    for (const r of band.rows ?? []) out.push({ places: [r.place, r.place], teamIds: [r.teamId] });
  }
  return out.sort((a, b) => a.places[0] - b.places[0]);
}

export interface TieToDecide {
  /** 「A 組第 2-3 名」 or 「第 9-10 名（各組第 3 名比較）」 */
  label: string;
  /** In the current order: the decided one, or a placeholder (team id). */
  teamIds: string[];
  decided: boolean;
}

/**
 * Ties the organizer decides (D24 step 6), decided or not — a decided one
 * can be changed. In-group ties once that group's matches are all over;
 * cross-group ties in the places-by-group-record bands once the whole group
 * stage is (those bands don't exist before).
 */
export function tiesToDecide(
  matches: Match[],
  sets: MatchSet[],
  tieOrders: readonly TieOrder[],
): TieToDecide[] {
  const out: TieToDecide[] = [];
  const seen = new Set<string>();
  const add = (label: string, rows: { teamId: string; tie: StandingRow["tie"] }[]) => {
    const key = rows[0].tie!.teamIds.join(",");
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ label, teamIds: rows.map((r) => r.teamId), decided: rows[0].tie!.decided });
  };
  const span = (a: number, b: number) => (a === b ? `${a}` : `${a}-${b}`);

  for (const [g, ids] of Object.entries(groupTeamIds(matches))) {
    const rows = standingsForGroup(matches, sets, g, ids, { tieOrders });
    for (const run of tieRuns(rows)) {
      const first = rows.indexOf(run[0]) + 1;
      add(`${g} 組第 ${span(first, first + run.length - 1)} 名`, run);
    }
  }
  for (const band of placementBands(matches, sets, { tieOrders })) {
    for (const run of tieRuns(band.rows ?? [])) {
      const places = span(run[0].place, run[run.length - 1].place);
      add(`第 ${places} 名（各組第 ${run[0].rank} 名比較）`, run);
    }
  }
  return out;
}

/** Consecutive rows sharing a tie. */
function tieRuns<T extends { tie: StandingRow["tie"] }>(rows: T[]): T[][] {
  const out: T[][] = [];
  for (const r of rows) {
    if (!r.tie) continue;
    const last = out[out.length - 1];
    if (last && last[0].tie!.teamIds.join(",") === r.tie.teamIds.join(",")) last.push(r);
    else out.push([r]);
  }
  return out;
}
