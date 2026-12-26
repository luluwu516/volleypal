import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { getCurrentTournament, getLogoVersion } from "@/lib/db/repository";
import { logoDataUrl } from "@/lib/logo";
import { OG_SIZE, ogImageSrc } from "@/lib/ogImage";
import { supabaseAdmin } from "@/lib/supabase/server";
import { themeOf } from "@/lib/theme";

/**
 * D25: the picture LINE / iMessage / Facebook show for a shared link: the
 * cup's logo on its theme color. Public, no cookies, nothing personal in it.
 *
 * A route rather than the opengraph-image file convention: that URL's hash
 * follows the source file, not the data, so a new logo would keep the old
 * URL. Versioned and cached like /api/logo instead: only the exact current
 * URL reads the logo and draws; any other query gets an uncached 307 to it,
 * so made-up queries can't make every request do the work.
 *
 * No text: the renderer's built-in font has no Chinese glyphs (they come out
 * as boxes) and a CJK font is megabytes. The cup's name is in og:title.
 */

export const dynamic = "force-dynamic";

const FOREVER = "public, max-age=31536000, s-maxage=31536000, immutable";
// A fallback drawn because something failed: gone soon after it recovers.
const BRIEFLY = "public, max-age=60, s-maxage=60";

export async function GET(req: Request) {
  let themeColor: string | null = null;
  let logo: string | null = null;
  let cacheControl = FOREVER;
  try {
    const tournament = await getCurrentTournament();
    const version = tournament ? await getLogoVersion(tournament.id) : null;
    const current = ogImageSrc(tournament?.theme_color, version);
    const { pathname, search } = new URL(req.url);
    if (pathname + search !== current) {
      return new Response(null, {
        status: 307,
        headers: { Location: current, "Cache-Control": "no-store" },
      });
    }
    themeColor = tournament?.theme_color ?? null;
    if (tournament && version !== null) logo = await readLogo(tournament.id);
  } catch (e) {
    console.error("[og] drawing the default image:", e);
    cacheControl = BRIEFLY;
  }

  let png: ArrayBuffer | null = null;
  if (logo) {
    try {
      png = await draw(themeColor, logo);
    } catch (e) {
      console.error("[og] could not draw the cup's logo:", e);
      cacheControl = BRIEFLY;
    }
  }
  png ??= await draw(themeColor, await defaultLogo());
  return new Response(png, {
    headers: { "Content-Type": "image/png", "Cache-Control": cacheControl },
  });
}

/** The cup's logo as a data: URL; null for WebP, which the renderer can't draw. */
async function readLogo(tournamentId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin()
    .from("tournament_logos")
    .select("mime, data")
    .eq("tournament_id", tournamentId)
    .maybeSingle();
  if (error) throw error;
  return data?.mime === "image/webp" ? null : logoDataUrl(data);
}

async function defaultLogo(): Promise<string> {
  const data = await readFile(join(process.cwd(), "public/logo.png"), "base64");
  return `data:image/png;base64,${data}`;
}

// Read to the end here: ImageResponse draws while streaming, so an error
// would otherwise surface after the 200 was already sent.
function draw(themeColor: string | null, logo: string): Promise<ArrayBuffer> {
  const c = themeOf(themeColor);
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundImage: `linear-gradient(135deg, ${c.primary}, ${c.to})`,
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logo} alt="" width={500} height={500} style={{ objectFit: "contain" }} />
      </div>
    ),
    OG_SIZE,
  ).arrayBuffer();
}
