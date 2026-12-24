import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { errorText, jsonError } from "@/lib/auth/guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { tryRateLimit, clientIp } from "@/lib/rateLimit";

const Body = z.object({
  action: z.literal("bump"),
  side: z.enum(["a", "b"]),
  delta: z.number().int().min(-3).max(3),
  setNo: z.number().int().min(1).max(3),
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

    // Hot path — a script or stuck finger can hammer the Postgres RPC hundreds
    // of times per second. Cap at 60 writes/min per (admin, match). Legitimate
    // rally scoring peaks at maybe 2/sec = 120/min, but 60/min is generous
    // once server round-trip latency is factored in, and 60 also matches the
    // per-set score ceiling.
    if (!(await tryRateLimit(`score:${sess.adminId}:${matchId}:${clientIp(req)}`, 60, 60))) {
      return jsonError("計分速度過快，請稍後", 429);
    }

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return jsonError("invalid body", 400);
    const body = parsed.data;
    const db = supabaseAdmin();

    // Snapshot state before the change for the audit log. Best-effort — if
    // it fails we still apply the score change.
    const { data: before } = await db
      .from("match_sets")
      .select("*")
      .eq("match_id", matchId)
      .order("set_no", { ascending: true });

    // Atomic increment in Postgres — no SELECT-then-UPDATE race. The function
    // is bump_match_score(), defined in migration 0001 and redefined in 0004
    // (which locks the match row so a concurrent finish is seen).
    const { error } = await db.rpc("bump_match_score", {
      p_match_id: matchId,
      p_set_no: body.setNo,
      p_side: body.side,
      p_delta: body.delta,
    });
    if (error) {
      // The function raises 'match_finished' on a finished match: a targeted
      // message instead of a generic failure.
      if (error.message?.includes("match_finished")) {
        return jsonError("比賽已結束，如需修改請先重新開放", 409);
      }
      throw error;
    }

    await db.from("score_edits").insert({
      match_id: matchId,
      admin_id: sess.adminId,
      set_no: body.setNo,
      before: before ?? [],
      after: body,
    });

    const { data: refreshed } = await db
      .from("match_sets")
      .select("*")
      .eq("match_id", matchId)
      .order("set_no", { ascending: true });
    return NextResponse.json({ sets: refreshed ?? [] });
  } catch (e) {
    console.error("/api/match/[matchId]/score failed", e);
    return jsonError(errorText(e), 500);
  }
}
