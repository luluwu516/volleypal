/**
 * Was a registration sent after registration closed?
 *
 * Judged by when the respondent submitted, per Google (submitted_at), not
 * when it reached us: a row the reconciliation brings in weeks later, or
 * one an admin pastes by hand, was still on time if it was sent on time.
 * Only when Google's time is missing does the server's receive time stand in.
 *
 * Exactly at the deadline is on time. No deadline set → never late.
 */
export function submittedAfterDeadline(
  submittedAt: string | null | undefined,
  receivedAt: string,
  closesAt: string | null | undefined,
): boolean {
  if (!closesAt) return false;
  const sent = Date.parse(submittedAt || receivedAt);
  const closes = Date.parse(closesAt);
  if (!Number.isFinite(sent) || !Number.isFinite(closes)) return false;
  return sent > closes;
}
