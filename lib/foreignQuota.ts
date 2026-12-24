import type { NonTaiwaneseScope } from "./db/types";

/**
 * Why confirming a whole team (team mode, D7) would break the foreign quota
 * (D8), or null. Both scopes are checked here, at confirmation — in team mode
 * the roster comes from the captain, so there is no team building to enforce
 * the per-team cap later.
 *
 *   tournament  this team's foreigners + those on teams already confirmed
 *   team        this team's foreigners alone
 *
 * A team with no foreigners is never held up by the tournament cap, even if
 * the cap is already exceeded (say an organizer lowered it after confirming):
 * confirming it doesn't make anything worse.
 */
export function teamConfirmForeignIssue(
  scope: NonTaiwaneseScope,
  max: number,
  counts: { teamForeign: number; confirmedForeign: number },
): string | null {
  const { teamForeign, confirmedForeign } = counts;
  if (scope === "team" && teamForeign > max) {
    return `這隊非台灣人 ${teamForeign} 人，超過每隊上限 ${max} 人`;
  }
  if (scope === "tournament" && teamForeign > 0 && teamForeign + confirmedForeign > max) {
    return `確認後全賽事非台灣人會有 ${teamForeign + confirmedForeign} 人，超過上限 ${max} 人`;
  }
  return null;
}
