/**
 * Browser only. Fetches `url` and saves the response as a file, named by its
 * Content-Disposition (or `fallbackName`). Throws on any failure, with the
 * route's JSON `error` when it sent one, so a caller that gates on "the file
 * was downloaded" (start new season, D17) only moves on when it was.
 * Returns the filename.
 */
export async function downloadFrom(url: string, fallbackName: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(j.error ?? `HTTP ${res.status}`);
  }
  const disposition = res.headers.get("content-disposition") ?? "";
  const filename = disposition.match(/filename="?([^";]+)"?/)?.[1] ?? fallbackName;

  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
  return filename;
}
