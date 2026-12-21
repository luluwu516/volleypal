/**
 * Waiver status is derived from the `waivers` table (D10), never stored on
 * the registration: a registration has signed iff some non-archived waiver
 * points at it. Keeping one source means an unmatch or an archive is
 * reflected everywhere at once, with nothing to keep in sync.
 */

import type { Waiver } from "@/lib/db/types";

/** Waivers that count: matched and not archived. */
export function countsAsSigned(w: Pick<Waiver, "registration_id" | "archived_at">) {
  return w.registration_id !== null && w.archived_at === null;
}

/**
 * Matched waivers per registration, earliest signature first. A player who
 * resubmitted has several; any one of them is enough.
 */
export function waiversByRegistration(waivers: Waiver[]): Map<string, Waiver[]> {
  const out = new Map<string, Waiver[]>();
  for (const w of waivers) {
    if (!countsAsSigned(w)) continue;
    const list = out.get(w.registration_id!) ?? [];
    list.push(w);
    out.set(w.registration_id!, list);
  }
  for (const list of out.values()) {
    list.sort((a, b) => a.signed_at.localeCompare(b.signed_at));
  }
  return out;
}

/** When the registration first signed, or null if it hasn't. */
export function signedAtOf(
  byRegistration: Map<string, Waiver[]>,
  registrationId: string,
): string | null {
  return byRegistration.get(registrationId)?.[0]?.signed_at ?? null;
}

/** The 未配對 waiver list: open rows, and archived ones kept for 復原. */
export function splitUnmatched(waivers: Waiver[]): {
  open: Waiver[];
  archived: Waiver[];
} {
  const open: Waiver[] = [];
  const archived: Waiver[] = [];
  for (const w of waivers) {
    if (w.registration_id !== null) continue;
    (w.archived_at === null ? open : archived).push(w);
  }
  const bySigned = (a: Waiver, b: Waiver) => a.signed_at.localeCompare(b.signed_at);
  return { open: open.sort(bySigned), archived: archived.sort(bySigned) };
}
