import { themeOf } from "@/lib/theme";

/**
 * The share preview image (D25): its URL, shared by the page metadata that
 * links to it and the route that draws it (app/api/og).
 */

export const OG_SIZE = { width: 1200, height: 630 };

/** Bump when the drawing itself changes, so cached images are replaced. */
const DESIGN = 1;

/** Everything the image depends on is in v, so a given URL never changes. */
export function ogImageSrc(themeColor: unknown, logoVersion: number | null): string {
  return `/api/og?v=${themeOf(themeColor).key}-${logoVersion ?? 0}-${DESIGN}`;
}

/**
 * The site's own address, for the absolute URLs crawlers need. Vercel sets
 * VERCEL_PROJECT_PRODUCTION_URL (host only, no protocol) on every deployment;
 * anywhere else it's the local server.
 */
export function siteUrl(env: Record<string, string | undefined> = process.env): URL {
  const host = env.VERCEL_PROJECT_PRODUCTION_URL;
  return new URL(host ? `https://${host}` : `http://localhost:${env.PORT || 3000}`);
}
