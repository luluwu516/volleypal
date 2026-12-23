/**
 * The archive viewer's first step (D5): throw away everything it doesn't
 * show, and every personal detail in what it does show, before any parsing,
 * converting or rendering. What isn't in the object can't leak into a
 * component, a log line or a screenshot.
 *
 * Two rules, both version-agnostic so they run before the upgrade chain:
 *  - Tables: only the ones the viewer displays pass. form_submissions (raw
 *    answers, review notes that quote emails), waivers and pending_waivers
 *    (names and emails of signers), and announcements (free text) never do.
 *  - Keys: PII_KEYS and the free-form answer blobs are deleted at any depth.
 *    The blobs are keyed by form question titles, which can't be listed.
 *
 * When a migration adds a personal column, add it to PII_KEYS; the
 * "every registration column" test in tests/archive.test.ts fails until
 * someone decides.
 */

export const PII_KEYS = ["phone", "email", "birthday"] as const;

/** Raw form answers: every PII field again, under arbitrary question titles. */
const BLOB_KEYS = ["raw_form_payload", "raw_payload", "responses"];

const KEPT = [
  "format_version",
  "exported_at",
  "tournament",
  "teams",
  "team_members",
  "registrations",
  "matches",
  "match_sets",
  // That year's logo (D25): an image, no personal data.
  "tournament_logos",
];

const DROP = new Set<string>([...PII_KEYS, ...BLOB_KEYS]);

function strip(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (!DROP.has(k)) out[k] = strip(x);
    return out;
  }
  return v;
}

export function redactBackup(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of KEPT) if (k in raw) out[k] = strip(raw[k]);
  return out;
}
