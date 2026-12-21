import type { Match, MatchSet } from "./db/types";
import type { MatchResult, StandingRow } from "./ranking";
import { buildStandings } from "./ranking";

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

export function standingsForGroup(
  matches: Match[],
  sets: MatchSet[],
  group: string,
  teamIds: string[],
): StandingRow[] {
  const groupMatches = matches.filter(
    (m) => m.stage === "group" && m.group_label === group,
  );
  return buildStandings(teamIds, matchesToResults(groupMatches, sets));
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

/** Every group's standings as team ids, best first — what autoFill reads
 *  group_rank sources from. */
export function groupStandings(matches: Match[], sets: MatchSet[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [g, ids] of Object.entries(groupTeamIds(matches))) {
    out[g] = standingsForGroup(matches, sets, g, ids).map((s) => s.teamId);
  }
  return out;
}
