import { z } from "zod";
import type { TieOrder } from "./ranking";

/**
 * `tournaments.tie_orders` (D24 step 6): each entry is one tie the organizer
 * decided on site, best first. Matched to a tie by its set of teams, so an
 * entry for teams that are no longer level (a score was corrected) just
 * stops applying.
 */
export const TieOrdersSchema = z.array(z.array(z.string().min(1)).min(2));

/** The stored orders, or none if the column is missing or malformed —
 *  never a guessed order. */
export function tieOrdersOf(row: { tie_orders?: unknown } | null | undefined): TieOrder[] {
  const r = TieOrdersSchema.safeParse(row?.tie_orders ?? []);
  return r.success ? r.data : [];
}
