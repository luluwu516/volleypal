import { NextResponse } from "next/server";
import { z } from "zod";
import { errorText, jsonError, unlockedAdminOr } from "@/lib/auth/guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { advanceBracket } from "@/lib/autoFillKnockout";
import { FORFEIT_REFUSAL_MESSAGE, type ForfeitRefusal } from "@/lib/forfeit";

/**
 * A team that didn't show up forfeits: the other side wins 25:0, 25:0
 * (lib/forfeit.ts). Unlike the other scoring routes this one is refused in
 * referee mode (403): a locked phone is in a player's hands.
 *
 * record_forfeit() (migration 0005) checks and writes in one transaction
 * under the match row lock, audit row included. No PIN: 「重新開放」 takes it
 * back like any finished match. Not a take-back itself (the match was
 * pending or live), so nothing to unfill; autoFill runs after, as in the
 * status route.
 */

const Body = z.object({ forfeitSide: z.enum(["a", "b"]) });

export async function POST(
  req: Request,
  { params }: { params: Promise<{ matchId: string }> },
) {
  const guard = await unlockedAdminOr();
  if ("response" in guard) return guard.response;
  try {
    const { matchId } = await params;
    if (!z.string().uuid().safeParse(matchId).success) return jsonError("找不到這場比賽", 404);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return jsonError("請重新整理頁面後再操作", 400);

    const db = supabaseAdmin();
    const { data, error } = await db.rpc("record_forfeit", {
      p_match_id: matchId,
      p_forfeit_side: parsed.data.forfeitSide,
      p_admin_id: guard.sess.adminId,
    });
    if (error) throw error;
    const result = data as { status: "ok" | "not_found" | ForfeitRefusal; winner_team_id?: string };
    if (result.status === "not_found") return jsonError("找不到這場比賽", 404);
    if (result.status !== "ok") return jsonError(FORFEIT_REFUSAL_MESSAGE[result.status], 409);

    const { data: match } = await db.from("matches").select("tournament_id").eq("id", matchId).single();
    if (match) await advanceBracket(db, match.tournament_id);

    return NextResponse.json({ ok: true, winnerTeamId: result.winner_team_id });
  } catch (e) {
    console.error("match forfeit failed", e);
    return jsonError(errorText(e), 500);
  }
}
