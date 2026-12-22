/**
 * Whether registration_mode is frozen (D6): once registration opens, the
 * forms people are filling in decide what the rows mean, so switching
 * individual ↔ team would leave half the submissions in the wrong shape.
 *
 * Keyed on registration_opens_at, which "start new season" (D17) clears, so
 * a new year is free to switch again. An unparseable stored time locks:
 * wrongly refusing a switch is a nuisance; wrongly allowing one mid-signup
 * is not.
 */
export function registrationModeLocked(opensAt: string | null, now: Date = new Date()): boolean {
  if (!opensAt) return false;
  const t = new Date(opensAt).getTime();
  if (Number.isNaN(t)) return true;
  return t <= now.getTime();
}
