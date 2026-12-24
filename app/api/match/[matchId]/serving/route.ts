import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { errorText, jsonError } from "@/lib/auth/guard";
import { supabaseAdmin } from "@/lib/supabase/server";

const Body = z.object({
  side: z.enum(["a", "b"]).nullable(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ matchId: string }> },
) {
  try {
    const sess = await getAdminSession();
    if (!sess.adminId) return jsonError("unauthorized", 401);
    const { matchId } = await params;
    if (sess.locked && sess.lockedMatchId && sess.lockedMatchId !== matchId) {
      return jsonError("locked to another match", 403);
    }
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return jsonError("invalid body", 400);
    const { side } = parsed.data;
    const db = supabaseAdmin();

    const { data: match, error: mErr } = await db
      .from("matches")
      .select("team_a_id, team_b_id")
      .eq("id", matchId)
      .maybeSingle();
    if (mErr) throw mErr;
    if (!match) return jsonError("找不到這場比賽", 404);
    const teamId = side === null ? null : side === "a" ? match.team_a_id : match.team_b_id;
    const { error } = await db
      .from("matches")
      .update({ serving_team_id: teamId })
      .eq("id", matchId);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("/api/match/[matchId]/serving failed", e);
    return jsonError(errorText(e), 500);
  }
}
