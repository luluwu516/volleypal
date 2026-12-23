/**
 * Why registration_mode can't be switched now, or null if it can (D6).
 * Shown as is by the settings page and the PATCH route.
 *
 * Two reasons, either one locks:
 *
 * - Rows exist (`hasEntries`: any registration or team). They have the
 *   current mode's shape; switching would put captain-built teams in front
 *   of individual mode's 一鍵分隊 (which replaces them), or individual
 *   players in front of team review. Checked first: its way out, a new
 *   season, also clears the opening time, so it unlocks both.
 * - Registration has opened: the forms people are filling in decide what
 *   each submission means, even before the first one arrives. An
 *   unparseable stored time locks: wrongly refusing a switch is a
 *   nuisance; wrongly allowing one mid-signup is not.
 *
 * The opening time alone used to decide, but it is optional and a new
 * season clears it, so a form could be taking teams while the mode was
 * still free to flip.
 */
export function registrationModeLocked(
  opensAt: string | null,
  hasEntries: boolean,
  now: Date = new Date(),
): string | null {
  if (hasEntries) {
    return "已有報名資料，不能切換。要切換請先用「開始新一屆」清空報名";
  }
  if (!opensAt) return null;
  const t = new Date(opensAt).getTime();
  if (Number.isNaN(t) || t <= now.getTime()) {
    return "報名已經開始，不能切換。要切換請先把報名開始時間改到以後";
  }
  return null;
}
