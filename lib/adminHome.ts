/**
 * Subtitle of the team-review tile on the admin home page (team mode).
 * `counts` is null when the count query failed: the tile then falls back to
 * plain text instead of breaking the home page.
 */
export function teamReviewSubtitle(
  counts: { total: number; unconfirmed: number } | null,
): string {
  if (!counts) return "確認付款、修改名單";
  if (counts.total === 0) return "尚無隊伍";
  if (counts.unconfirmed === 0) return `${counts.total} 隊`;
  return `${counts.total} 隊 · ${counts.unconfirmed} 隊待確認`;
}
