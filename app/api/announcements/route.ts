import { NextResponse } from "next/server";
import { listAnnouncements } from "@/lib/db/repository";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// Polled by every open page (AnnouncementsProvider). The answer is public
// and the same for everyone (no cookie read, none set), so the CDN may hand
// one copy to all phones for 3 s: one database round per 3 s instead of one
// per phone per poll. Only success is cached; an error must not stick.
// hasLive drives the bottom nav's live dot, so that needs no poll of its own.
export async function GET() {
  try {
    const [announcements, live] = await Promise.all([
      listAnnouncements(),
      supabaseAdmin()
        .from("matches")
        .select("id", { count: "exact", head: true })
        .eq("status", "live"),
    ]);
    if (live.error) throw live.error;
    return NextResponse.json(
      { announcements, hasLive: (live.count ?? 0) > 0 },
      { headers: { "Cache-Control": "public, s-maxage=3" } },
    );
  } catch (e) {
    // Real error → surface it. Client provider keeps its last-good state
    // and shows a stale banner instead of silently blanking the drawer,
    // which used to hide a Supabase outage as "no broadcasts".
    console.error("/api/announcements failed", e);
    return NextResponse.json(
      { error: "failed to load" },
      { status: 500 },
    );
  }
}
