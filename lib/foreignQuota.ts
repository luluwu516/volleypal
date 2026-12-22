import type { NonTaiwaneseScope } from "./db/types";

/**
 * Whether confirming one player (individual mode) would break the foreign
 * quota (D8). Only the tournament scope counts at confirmation — v1's rule,
 * the cap applies to the whole roster. The team scope is a per-team cap, which
 * team building enforces as a hard constraint (lib/teamBalancer), so it must
 * not hold up confirmation; "none" has no cap at all (its stored number,
 * default 0, means nothing).
 */
export function confirmBlockedByForeignQuota(
  scope: NonTaiwaneseScope,
  max: number,
  activeForeignCount: number,
  player: { isTaiwanese: boolean },
): boolean {
  if (scope !== "tournament" || player.isTaiwanese) return false;
  return activeForeignCount >= max;
}
