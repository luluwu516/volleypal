/**
 * Number inputs keep the raw string in state and convert only when the value
 * is used. Storing Number(e.target.value) turned an emptied field into 0, and
 * typing 2 after that left "02" on screen (the state was already 2, so React
 * had nothing to rewrite).
 */

/** The integer typed into a number input, or null if blank / not an integer. */
export function parseIntInput(raw: string): number | null {
  const s = raw.trim();
  return /^-?\d+$/.test(s) ? Number(s) : null;
}

/**
 * What to tell the organizer when the field holds no integer, or null. Only
 * that: the allowed range is checked by the API routes.
 */
export function intInputIssue(label: string, raw: string): string | null {
  if (parseIntInput(raw) !== null) return null;
  return raw.trim() === "" ? `請填寫${label}` : `${label}要填整數`;
}
