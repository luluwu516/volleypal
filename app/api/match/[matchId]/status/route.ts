import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { errorText, jsonError } from "@/lib/auth/guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import {
  advanceBracket,
  applyUnfills,
  planUnfills,
  readFillMatches,
  unfillBlockedMessage,
} from "@/lib/autoFillKnockout";
import { STALE_VIEW_MESSAGE, staleView } from "@/lib/staleView";

const Body = z.object({
  status: z.enum(["pending", "live", "finished"]),
  winnerSide: z.enum(["a", "b"]).optional(),
  // What the scoreboard showed; see staleView().
  expectedStatus: z.enum(["pending", "live", "finished", "canceled"]),
  expectedWinnerTeamId: z.string().uuid().nullable(),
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
    // The scoreboard is the only caller; a page loaded before
    // expectedStatus existed sends a body without it.
    if (!parsed.success) return jsonError("請重新整理頁面後再操作", 400);
    const body = parsed.data;
    const db = supabaseAdmin();

    const { data: match, error: mErr } = await db
      .from("matches")
      .select("team_a_id, team_b_id, started_at, tournament_id, status, winner_team_id")
      .eq("id", matchId)
      .maybeSingle();
    if (mErr) throw mErr;
    if (!match) return jsonError("找不到這場比賽", 404);
    if (
      staleView(
        { status: body.expectedStatus, winnerTeamId: body.expectedWinnerTeamId },
        { status: match.status, winnerTeamId: match.winner_team_id },
      )
    ) {
      return jsonError(STALE_VIEW_MESSAGE, 409);
    }

    const patch: Record<string, unknown> = { status: body.status };
    if (body.status === "finished" && body.winnerSide) {
      patch.winner_team_id = body.winnerSide === "a" ? match.team_a_id : match.team_b_id;
    } else if (body.status !== "finished") {
      patch.winner_team_id = null;
    }
    if (body.status === "live" && !match.started_at) {
      patch.started_at = new Date().toISOString();
    }

    // Taking a result back: a finished match reopened (or re-finished with
    // the other winner), or a canceled one put back on. Slots already filled
    // from it are cleared, and refused if the next round has started.
    const newWinner = "winner_team_id" in patch ? patch.winner_team_id : match.winner_team_id;
    const takesBack =
      (match.status === "finished" &&
        (body.status !== "finished" || newWinner !== match.winner_team_id)) ||
      (match.status === "canceled" && body.status !== match.status);
    let clears: ReturnType<typeof planUnfills>["clears"] = [];
    if (takesBack) {
      const plan = planUnfills(await readFillMatches(db, match.tournament_id), matchId);
      if (plan.blocked.length > 0) return jsonError(unfillBlockedMessage(plan.blocked), 409);
      clears = plan.clears;
    }

    // Conditional on what was read, so a change landing between the read and
    // this write (another phone) is refused rather than overwritten.
    let write = db.from("matches").update(patch).eq("id", matchId).eq("status", match.status);
    write = match.winner_team_id
      ? write.eq("winner_team_id", match.winner_team_id)
      : write.is("winner_team_id", null);
    const { data: written, error } = await write.select("id");
    if (error) throw error;
    if (!written?.length) return jsonError(STALE_VIEW_MESSAGE, 409);

    // Cleared after the status write, so an advanceBracket() running for
    // another match now reads this one as not finished and can't refill.
    await applyUnfills(db, clears);

    // Fill every empty knockout slot the results now determine (D20's single
    // rule), referees included (planned at generation time, D13). Also after
    // a take-back: whatever is still known (e.g. the other semi) fills again.
    // Best-effort, logs on error.
    await advanceBracket(db, match.tournament_id);

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("match status failed", e);
    return jsonError(errorText(e), 500);
  }
}
