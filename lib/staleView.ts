import type { MatchStatus } from "./db/types";

export const STALE_VIEW_MESSAGE =
  "這場比賽剛被另一支手機改過，畫面已更新，請確認後再操作";

export interface MatchView {
  status: MatchStatus;
  winnerTeamId: string | null;
}

/**
 * The scoreboard sends the status and winner it shows; a status change based
 * on anything else is refused. Two phones on one match: A finishes it, B
 * still shows it live (or finished the other way) and taps finish — without
 * this, B's stale suggestion overwrites A's result.
 */
export function staleView(shown: MatchView, current: MatchView): boolean {
  return shown.status !== current.status || shown.winnerTeamId !== current.winnerTeamId;
}
