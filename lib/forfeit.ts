import type { MatchStatus } from "./db/types";

/**
 * A team that doesn't show up forfeits: the other side wins 25:0, 25:0 (the
 * standings then count it as an ordinary 2:0, D24). Written in one step by
 * record_forfeit() (migration 0005), which checks these same conditions
 * under the match row lock; this copy decides whether the scoring screen
 * offers the button, and words the refusals.
 *
 * Only a match nobody has scored in: once points are on the board it ends
 * the normal way. Reversible: 「重新開放」 takes the result back like any
 * finished match.
 */
export const FORFEIT_POINTS = 25;

export type ForfeitRefusal = "not_open" | "teams_unknown" | "has_points";

export const FORFEIT_REFUSAL_MESSAGE: Record<ForfeitRefusal, string> = {
  not_open: "這場比賽已結束或已取消，不能記錄棄權",
  teams_unknown: "這場比賽的隊伍還沒確定，不能記錄棄權",
  has_points: "這場比賽已經有得分，請照一般流程結束比賽",
};

export function forfeitRefusal(m: {
  status: MatchStatus;
  teamAId: string | null;
  teamBId: string | null;
  sets: ReadonlyArray<{ score_a: number; score_b: number }>;
}): ForfeitRefusal | null {
  if (m.status !== "pending" && m.status !== "live") return "not_open";
  if (!m.teamAId || !m.teamBId) return "teams_unknown";
  if (m.sets.some((s) => s.score_a > 0 || s.score_b > 0)) return "has_points";
  return null;
}
