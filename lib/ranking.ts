/**
 * Pool-play ranking (D24, after FIVB and US amateur rules).
 *
 *   1. Wins.
 *   2. Exactly two teams on the same wins: their match(es) with each other.
 *   3. Three or more: only the matches among them — wins, then set ratio,
 *      then point ratio. Of those still level, exactly two left → their own
 *      match; three or more → on to 4.
 *   4. Set ratio (sets won ÷ sets lost), all matches.
 *   5. Point ratio (points won ÷ points lost), all matches.
 *   6. Still level: the organizer decides on site (draw, playoff, rock-paper-
 *      scissors — the app doesn't care how) and records the order.
 *
 * Never total points or total sets: teams that played more three-set matches
 * pile up more of both (2026 SoCal advanced on total points and hit exactly
 * that). A zero denominator is infinite — v1 counted it as the numerator, so
 * 4:0 in sets ranked below 5:1.
 *
 * Wins among them come first in step 3 because a time-limited group match can
 * be won 1:1 on points: a team that beat both others 1:1 has a mini-table set
 * ratio of 1, below a team it beat that won its other match 2:0. In a
 * best-of-three without time limits the wins among them already decide the
 * set ratio, so the order is the same as ratios alone.
 *
 * Across groups (placement bands by group record) the teams never met, so 2
 * and 3 are skipped: wins, set ratio, point ratio, organizer.
 *
 * Only finished matches count (canceled ones don't). A forfeit is recorded
 * on the scoreboard as 25:0, 25:0 (record_forfeit(), migration 0005), so it
 * is an ordinary 2:0 here. A time-limited group match can stop mid-set:
 * the leader wins, and the partial set counts toward sets and points as it
 * stood.
 *
 * rule "v1" is the 2026 rule (wins, total points, set ratio, point ratio,
 * team id), kept only so format-version-1 archives (D5) show the standings
 * that decided that year's knockout.
 */

export interface MatchResult {
  teamAId: string;
  teamBId: string;
  /** Per-set scores; e.g. [{a:25,b:23},{a:22,b:25},{a:15,b:10}] */
  sets: Array<{ scoreA: number; scoreB: number }>;
  winnerTeamId: string;
}

/**
 * Teams level after every criterion. teamIds is the set, sorted — the same
 * on every row of the tie, and the key an organizer's order is matched by.
 */
export interface Tie {
  teamIds: string[];
  /** An organizer's order for exactly this set of teams was applied. */
  decided: boolean;
}

export interface StandingRow {
  teamId: string;
  matchesPlayed: number;
  wins: number;
  losses: number;
  setsWon: number;
  setsLost: number;
  pointsWon: number;
  pointsLost: number;
  setRatio: number;
  pointRatio: number;
  /** Null unless level with others on every criterion (D24 step 6). */
  tie: Tie | null;
}

export type RankRule = "d24" | "v1";

/** An organizer's decided order for one tie, best first. */
export type TieOrder = readonly string[];

export interface RankOptions {
  /** Default "d24". */
  rule?: RankRule;
  tieOrders?: readonly TieOrder[];
}

export function emptyRow(teamId: string): StandingRow {
  return {
    teamId,
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    setsWon: 0,
    setsLost: 0,
    pointsWon: 0,
    pointsLost: 0,
    setRatio: 0,
    pointRatio: 0,
    tie: null,
  };
}

/** won ÷ lost; nothing lost is infinite, nothing at all is 0. */
export function ratio(won: number, lost: number): number {
  if (lost === 0) return won === 0 ? 0 : Infinity;
  return won / lost;
}

function applyResult(row: StandingRow, side: "A" | "B", result: MatchResult) {
  let setsA = 0;
  let setsB = 0;
  let pointsA = 0;
  let pointsB = 0;
  for (const s of result.sets) {
    pointsA += s.scoreA;
    pointsB += s.scoreB;
    if (s.scoreA > s.scoreB) setsA++;
    else if (s.scoreB > s.scoreA) setsB++;
  }
  const mine = side === "A" ? result.teamAId : result.teamBId;
  row.matchesPlayed += 1;
  row.setsWon += side === "A" ? setsA : setsB;
  row.setsLost += side === "A" ? setsB : setsA;
  row.pointsWon += side === "A" ? pointsA : pointsB;
  row.pointsLost += side === "A" ? pointsB : pointsA;
  if (result.winnerTeamId === mine) row.wins += 1;
  else row.losses += 1;
}

function tally(teamIds: readonly string[], results: readonly MatchResult[]): Map<string, StandingRow> {
  const rows = new Map<string, StandingRow>();
  for (const id of teamIds) rows.set(id, emptyRow(id));
  for (const r of results) {
    const a = rows.get(r.teamAId);
    const b = rows.get(r.teamBId);
    if (a) applyResult(a, "A", r);
    if (b) applyResult(b, "B", r);
  }
  for (const row of rows.values()) {
    row.setRatio = ratio(row.setsWon, row.setsLost);
    row.pointRatio = ratio(row.pointsWon, row.pointsLost);
  }
  return rows;
}

export function buildStandings(
  teamIds: readonly string[],
  results: readonly MatchResult[],
  opts: RankOptions = {},
): StandingRow[] {
  const rows = [...tally(teamIds, results).values()];
  if (opts.rule === "v1") return rows.sort(compareV1);
  return rankRows(rows, results, true, opts.tieOrders ?? []);
}

// ---------------------------------------------------------------------------
// D24

/** Higher first. Not subtraction: Infinity - Infinity is NaN. */
const desc = (a: number, b: number) => (a > b ? -1 : a < b ? 1 : 0);

/** Split rows already sorted by `cmp` into runs that `cmp` can't separate. */
function runs<T>(sorted: T[], cmp: (a: T, b: T) => number): T[][] {
  const out: T[][] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && cmp(last[0], r) === 0) last.push(r);
    else out.push([r]);
  }
  return out;
}

/** Sort, then break each level run with `next`. */
function by<T>(rows: T[], cmp: (a: T, b: T) => number, next: (level: T[]) => T[]): T[] {
  return runs([...rows].sort(cmp), cmp).flatMap((run) => (run.length === 1 ? run : next(run)));
}

const byRatios = (a: StandingRow, b: StandingRow) =>
  desc(a.setRatio, b.setRatio) || desc(a.pointRatio, b.pointRatio);

/**
 * Rank rows with D24. `headToHead` false for rows from different groups
 * (steps 2 and 3 skipped). Rows are copied; `tie` is set on each.
 */
function rankRows(
  input: StandingRow[],
  results: readonly MatchResult[],
  headToHead: boolean,
  tieOrders: readonly TieOrder[],
): StandingRow[] {
  const rows = input.map((r) => ({ ...r, tie: null }));

  // Steps 4–5, then 6.
  const overall = (level: StandingRow[]) => by(level, byRatios, (still) => organizer(still, tieOrders));

  // Step 2: exactly two — their own matches, else on to 4.
  const pair = (two: StandingRow[]) => {
    const [x, y] = two;
    let xw = 0;
    let yw = 0;
    for (const r of results) {
      const between =
        (r.teamAId === x.teamId && r.teamBId === y.teamId) || (r.teamAId === y.teamId && r.teamBId === x.teamId);
      if (!between) continue;
      if (r.winnerTeamId === x.teamId) xw++;
      else if (r.winnerTeamId === y.teamId) yw++;
    }
    if (xw === yw) return overall(two);
    return xw > yw ? [x, y] : [y, x];
  };

  // Step 3: three or more — a table of only their matches with each other:
  // wins among them, then set ratio, then point ratio.
  const mini = (level: StandingRow[]) => {
    const ids = new Set(level.map((r) => r.teamId));
    const among = results.filter((r) => ids.has(r.teamAId) && ids.has(r.teamBId));
    const table = tally([...ids], among);
    const cmp = (a: StandingRow, b: StandingRow) => {
      const ta = table.get(a.teamId)!;
      const tb = table.get(b.teamId)!;
      return desc(ta.wins, tb.wins) || byRatios(ta, tb);
    };
    return by(level, cmp, (still) => (still.length === 2 ? pair(still) : overall(still)));
  };

  const level = (sameWins: StandingRow[]) => {
    if (!headToHead) return overall(sameWins);
    return sameWins.length === 2 ? pair(sameWins) : mini(sameWins);
  };

  return by(rows, (a, b) => desc(a.wins, b.wins), level);
}

/** Step 6: the organizer's order for exactly this set, if there is one. */
function organizer(level: StandingRow[], tieOrders: readonly TieOrder[]): StandingRow[] {
  const teamIds = level.map((r) => r.teamId).sort();
  const order = tieOrders.find((o) => sameSet(o, teamIds));
  const decided = Boolean(order);
  const sorted = order
    ? [...level].sort((a, b) => order.indexOf(a.teamId) - order.indexOf(b.teamId))
    : [...level].sort((a, b) => a.teamId.localeCompare(b.teamId));
  for (const r of sorted) r.tie = { teamIds, decided };
  return sorted;
}

export function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return s.size === a.length && b.every((x) => s.has(x));
}

// ---------------------------------------------------------------------------
// v1 (2026), for format-version-1 archives only

function compareV1(a: StandingRow, b: StandingRow): number {
  // v1's ratio: a zero denominator counted as the numerator.
  const v1Ratio = (won: number, lost: number) => (lost === 0 ? won : won / lost);
  if (b.wins !== a.wins) return b.wins - a.wins;
  if (b.pointsWon !== a.pointsWon) return b.pointsWon - a.pointsWon;
  const sr = v1Ratio(b.setsWon, b.setsLost) - v1Ratio(a.setsWon, a.setsLost);
  if (sr !== 0) return sr;
  const pr = v1Ratio(b.pointsWon, b.pointsLost) - v1Ratio(a.pointsWon, a.pointsLost);
  if (pr !== 0) return pr;
  return a.teamId.localeCompare(b.teamId);
}

// ---------------------------------------------------------------------------
// Across groups

export interface GroupRecordPlace {
  place: number;
  teamId: string;
  group: string;
  rank: number;
  tie: Tie | null;
}

/**
 * Places decided by group record — a tier set not to play (D19) and the ranks
 * below bronze (D12). Each rank in the band is a sub-band: every group's #r
 * ranked against each other, before any #(r+1). Across groups there is no
 * head-to-head (D24): wins, set ratio, point ratio, then the organizer. Fair
 * because the groups are the same size and played the same number of matches.
 *
 * @param byGroup each group's standings, best first
 * @param ranks the band of group ranks, inclusive
 * @param firstPlace the place the band starts at
 */
export function placementsByGroupRecord(
  byGroup: Record<string, StandingRow[]>,
  ranks: [number, number],
  firstPlace: number,
  opts: RankOptions = {},
): GroupRecordPlace[] {
  const out: GroupRecordPlace[] = [];
  let place = firstPlace;
  for (let rank = ranks[0]; rank <= ranks[1]; rank++) {
    const atRank = Object.keys(byGroup)
      .sort()
      .flatMap((group) => {
        const row = byGroup[group][rank - 1];
        return row ? [{ row, group }] : [];
      });
    const groupOf = new Map(atRank.map((x) => [x.row.teamId, x.group]));
    const ranked =
      opts.rule === "v1"
        ? atRank.map((x) => ({ ...x.row, tie: null })).sort(compareV1)
        : rankRows(atRank.map((x) => x.row), [], false, opts.tieOrders ?? []);
    for (const r of ranked) {
      out.push({ place: place++, teamId: r.teamId, group: groupOf.get(r.teamId)!, rank, tie: r.tie });
    }
  }
  return out;
}
