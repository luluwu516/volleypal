import { supabaseAdmin } from "@/lib/supabase/server";
import { logoVersion } from "@/lib/db/repository";
import { LOGO_MIMES } from "@/lib/logo";

/**
 * D25: the cup's logo, public. Same origin, so the CSP's img-src 'self'
 * already covers it; nothing in proxy.ts is loosened.
 *
 * Pages link to /api/logo?v=<updated_at as ms> (logoSrc()). When v is the
 * current version the image is sent and cached for a year: a new upload
 * changes the URL. s-maxage lets Vercel's CDN keep it too, so phones loading
 * the same version don't each reach the function and the database.
 *
 * Any other v (an old page, none, or made up) is answered from updated_at
 * alone with a 307 to the current URL, not cached. Only the current URL ever
 * reads the image itself (up to 270 KB of base64), and that one the CDN
 * caches — so a loop over ?v=1, ?v=2… can't pull the image from the
 * database on every request and burn the month's egress.
 *
 * Served with nosniff and a sandboxing CSP: the bytes were checked on
 * upload, this is the second lock.
 */

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const db = supabaseAdmin();
  const { data: meta, error: metaErr } = await db
    .from("tournament_logos")
    .select("updated_at")
    .limit(1)
    .maybeSingle();
  if (metaErr) return new Response("failed to load", { status: 500 });
  if (!meta) return notFound();
  const current = String(logoVersion(meta.updated_at));
  if (new URL(req.url).searchParams.get("v") !== current) {
    // Relative, so it doesn't depend on the host req.url carries.
    return new Response(null, {
      status: 307,
      headers: { Location: `/api/logo?v=${current}`, "Cache-Control": "no-store" },
    });
  }
  const { data, error } = await db
    .from("tournament_logos")
    .select("mime, data")
    .limit(1)
    .maybeSingle();
  if (error) return new Response("failed to load", { status: 500 });
  if (!data || !(LOGO_MIMES as readonly string[]).includes(data.mime)) return notFound();
  return new Response(Buffer.from(data.data, "base64"), {
    headers: {
      "Content-Type": data.mime,
      "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

function notFound() {
  return new Response("no logo", { status: 404, headers: { "Cache-Control": "no-cache" } });
}
