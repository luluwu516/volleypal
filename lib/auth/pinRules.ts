// Pure, so the admin UI can check a PIN before sending it.

/**
 * Rules for a PIN being set now (D18). v1 allowed 4 characters; existing
 * shorter PINs still log in, but nothing new is created under 6 digits.
 * Returns an error message, or null if the PIN is acceptable.
 */
export function newPinProblem(pin: string): string | null {
  if (!/^\d+$/.test(pin)) return "PIN 只能是數字";
  if (pin.length < 6) return "PIN 至少 6 位數";
  if (pin.length > 12) return "PIN 最多 12 位數";
  return null;
}
