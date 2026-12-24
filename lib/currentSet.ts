/**
 * The set being played: the highest-numbered set with any points, else set 1.
 * Not simply the last row: tapping +1 then −1 on a later set's tab leaves a
 * 0:0 row behind, and the set in play must still win.
 */
export function currentSet(sets: { set_no: number; score_a: number; score_b: number }[]): number {
  let no = 1;
  for (const s of sets) {
    if ((s.score_a > 0 || s.score_b > 0) && s.set_no > no) no = s.set_no;
  }
  return no;
}
