import { NextResponse } from "next/server";
import { formatInTimeZone } from "date-fns-tz";
import { getAdminSession } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { tryRateLimit, clientIp } from "@/lib/rateLimit";
import { buildBackupPayload } from "@/lib/backup";

const TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";

// Dump every table of the tournament as one JSON file (see lib/backup.ts for
// the shape). Handy for end-of-event archival — history lives only in these
// files (D1) — and the input to import and the archive viewer. Admin-only;
// served inline so the browser saves it via Content-Disposition.
//
// Contains every form submission verbatim (all PII from the Google Forms) so
// backups are complete enough to spin up a fresh Supabase during an event.
// Blocked in locked (referee) mode — a phone handed to a scorer should not
// be able to walk off with a copy of the roster.
export async function GET(req: Request) {
  const sess = await getAdminSession();
  if (!sess.adminId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (sess.locked) {
    return NextResponse.json({ error: "locked" }, { status: 403 });
  }
  if (!(await tryRateLimit(`export:${sess.adminId}:${clientIp(req)}`, 10, 60))) {
    return NextResponse.json(
      { error: "匯出過於頻繁,請稍後再試" },
      { status: 429 },
    );
  }

  let payload;
  try {
    payload = await buildBackupPayload(supabaseAdmin());
  } catch (e) {
    console.error("export failed", e);
    const message =
      typeof e === "object" && e && "message" in e
        ? String((e as { message: unknown }).message)
        : String(e);
    return NextResponse.json({ error: `匯出失敗:${message}` }, { status: 500 });
  }
  if (!payload) {
    return NextResponse.json({ error: "no tournament" }, { status: 404 });
  }
  const tid = payload.tournament.id as string;
  const body = {
    ...payload,
    exported_at: new Date().toISOString(),
    exported_by: sess.adminName,
  };

  // Date, not tournament.year: every backup taken during a tournament would
  // otherwise land on the same name and overwrite the previous one in the
  // browser's download folder, which defeats the point of taking one before a
  // risky change. Rendered in the event's timezone so the filename matches the
  // day the admin actually pressed the button.
  const day = formatInTimeZone(new Date(), TZ, "yyyyMMdd");
  const filename = `volleypal-${day}-${tid.slice(0, 8)}.json`;
  return new NextResponse(JSON.stringify(body, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
