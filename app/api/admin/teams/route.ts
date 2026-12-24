import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { refuseInTeamMode } from "@/lib/auth/individualModeOnly";
import { supabaseAdmin } from "@/lib/supabase/server";
import { findAdminByPin } from "@/lib/auth/pin";
import { tryRateLimit, clientIp } from "@/lib/rateLimit";
import { errorText } from "@/lib/auth/guard";
import { hasStartedMatches } from "@/lib/db/repository";
import { replaceTeams, TEAMS_STALE_MESSAGE, TEAMS_STARTED_MESSAGE } from "@/lib/replaceTeams";

const Body = z.object({
  tournamentId: z.string().uuid(),
  pin: z.string().min(4).max(32).optional(),
  /** How many teams the organizer's screen showed (see generate). */
  expectedTeamCount: z.number().int().min(0),
});

/**
 * Remove all teams (and the not-yet-played schedule) for a tournament: the
 * 取消分隊 button. Registrations stay. Refused once a match is live or
 * finished — that would delete scores — and when another phone changed the
 * teams since this one's screen loaded.
 *
 * Destructive — requires the current admin's PIN whenever any team exists,
 * so a session-hijack or fat-finger can't wipe the roster in one tap.
 */
export async function DELETE(req: Request) {
  const sess = await getAdminSession();
  if (!sess.adminId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (sess.locked) {
    return NextResponse.json({ error: "locked" }, { status: 403 });
  }
  const teamMode = await refuseInTeamMode();
  if (teamMode) return teamMode;
  const body = Body.parse(await req.json());
  const db = supabaseAdmin();

  if (await hasStartedMatches(body.tournamentId)) {
    return NextResponse.json({ error: TEAMS_STARTED_MESSAGE }, { status: 409 });
  }
  const { count: existing, error: cErr } = await db
    .from("teams")
    .select("id", { count: "exact", head: true })
    .eq("tournament_id", body.tournamentId);
  if (cErr) return NextResponse.json({ error: cErr.message }, { status: 400 });
  if ((existing ?? 0) !== body.expectedTeamCount) {
    return NextResponse.json({ error: TEAMS_STALE_MESSAGE }, { status: 409 });
  }
  // Only gate when there's actually something to lose.
  if ((existing ?? 0) > 0) {
    if (!body.pin) {
      return NextResponse.json(
        { error: "pin_required", message: "需輸入 PIN 才能取消目前分隊" },
        { status: 401 },
      );
    }
    if (!(await tryRateLimit(`teams-delete:${clientIp(req)}`, 5, 60))) {
      return NextResponse.json(
        { error: "嘗試次數過多,請稍後再試" },
        { status: 429 },
      );
    }
    const admin = await findAdminByPin(body.pin);
    if (!admin || admin.id !== sess.adminId) {
      return NextResponse.json({ error: "PIN 不正確" }, { status: 401 });
    }
  }

  try {
    const refused = await replaceTeams(body.tournamentId, body.expectedTeamCount, []);
    if (refused) return refused;
  } catch (e) {
    return NextResponse.json({ error: errorText(e) }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
