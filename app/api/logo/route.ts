import { supabaseAdmin } from "@/lib/supabase/server";
import { logoVersion } from "@/lib/db/repository";
import { LOGO_MIMES } from "@/lib/logo";

/**
 * D25: the cup's logo, public. Same origin, so the CSP's img-src 'self'
 * already covers it; nothing in proxy.ts is loosened.
 *
 * Pages link to /api/logo?v=<updated_at as ms> (logoSrc()). When v is the
 * current version the response is cached for a year: a new upload changes
 * the URL. s-maxage lets Vercel's CDN keep it too, so phones loading the
 * same version don't each reach the function and the database. Any other
 * v (an old page, or none) gets the current logo but
 * must revalidate, so a stale link never pins an old image.
 *
 * Served with nosniff and a sandboxing CSP: the bytes were checked on
 * upload, this is the second lock.
 */

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { data, error } = await supabaseAdmin()
    .from("tournament_logos")
    .select("mime, data, updated_at")
    .limit(1)
    .maybeSingle();
  if (error) return new Response("failed to load", { status: 500 });
  if (!data || !(LOGO_MIMES as readonly string[]).includes(data.mime)) {
    return new Response("no logo", { status: 404, headers: { "Cache-Control": "no-cache" } });
  }
  const current = String(logoVersion(data.updated_at));
  const asked = new URL(req.url).searchParams.get("v");
  return new Response(Buffer.from(data.data, "base64"), {
    headers: {
      "Content-Type": data.mime,
      "Cache-Control":
        asked === current ? "public, max-age=31536000, s-maxage=31536000, immutable" : "public, max-age=0, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
