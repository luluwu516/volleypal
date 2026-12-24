/**
 * Who won, from the set scores (2026-12 decision):
 *   1. more sets won — a 2:1 win stands even with fewer total points;
 *   2. sets level (a time-limited group match stopped at 1:1, or mid-set),
 *      more total points;
 *   3. still level → null: the organizer picks on the scoring screen.
 * A 0:0 set hasn't been played and counts for nothing; a set level on points
 * (stopped mid-set) counts for neither side.
 *
 * Only a suggestion: the status route records whichever side the organizer
 * confirms.
 */
export interface SetScore {
  score_a: number;
  score_b: number;
}

export interface WinnerSummary {
  setsA: number;
  setsB: number;
  pointsA: number;
  pointsB: number;
  winner: "a" | "b" | null;
  /** Which rule decided it; null when nothing did. */
  by: "sets" | "points" | null;
}

export function matchWinner(sets: SetScore[]): WinnerSummary {
  let setsA = 0;
  let setsB = 0;
  let pointsA = 0;
  let pointsB = 0;
  for (const s of sets) {
    pointsA += s.score_a;
    pointsB += s.score_b;
    if (s.score_a > s.score_b) setsA++;
    else if (s.score_b > s.score_a) setsB++;
  }
  if (setsA !== setsB) return { setsA, setsB, pointsA, pointsB, winner: setsA > setsB ? "a" : "b", by: "sets" };
  if (pointsA !== pointsB) {
    return { setsA, setsB, pointsA, pointsB, winner: pointsA > pointsB ? "a" : "b", by: "points" };
  }
  return { setsA, setsB, pointsA, pointsB, winner: null, by: null };
}
