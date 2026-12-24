import { NextResponse } from "next/server";
import { z } from "zod";
import { unlockedAdminOr, errorText, jsonError } from "@/lib/auth/guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { findAdminByPin } from "@/lib/auth/pin";
import { tryRateLimit, clientIp } from "@/lib/rateLimit";
import {
  advanceBracket,
  applyUnfills,
  planUnfills,
  readFillMatches,
  unfillBlockedMessage,
} from "@/lib/autoFillKnockout";

const CancelBody = z.object({ pin: z.string().min(4).max(32) });

/**
 * Cancel (soft) a single scheduled match. Used when the venue's booked time
 * is running out and admin needs to trim the tail (typically a placement
 * game). Sets status='canceled' rather than hard-deleting so players still
 * see the match on the schedule, marked as intentionally dropped, instead
 * of it silently vanishing and looking like a display bug.
 *
 * Guards:
 *   - only `status = 'pending'` — live/finished matches carry results the
 *     bracket / standings depend on. Checked again in the write itself, so a
 *     phone starting the match meanwhile isn't overridden.
 *   - PIN re-check to prevent fat-finger cancellation mid-event
 *
 * Afterwards autoFill runs: a canceled group match counts as over, so
 * canceling the last one ends the group stage and the knockout fills.
 *
 * Un-cancel path: the 還原 button on the schedule list (PATCH below).
 */
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const guard = await unlockedAdminOr();
    if ("response" in guard) return guard.response;
    const { id } = await params;
    const parsed = CancelBody.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return jsonError("請輸入 PIN", 400);

    if (!(await tryRateLimit(`match-cancel:${clientIp(req)}`, 5, 60))) {
      return jsonError("嘗試次數過多，請稍後再試", 429);
    }
    const admin = await findAdminByPin(parsed.data.pin);
    if (!admin || admin.id !== guard.sess.adminId) return jsonError("PIN 不正確", 401);

    const db = supabaseAdmin();
    const { data: match, error: qErr } = await db
      .from("matches")
      .select("id, status, stage, tournament_id")
      .eq("id", id)
      .maybeSingle();
    if (qErr) throw qErr;
    if (!match) return jsonError("找不到這場比賽", 404);
    if (match.status !== "pending") {
      return jsonError(`只能取消尚未開打的比賽（目前狀態：${match.status}）`, 400);
    }

    const { data: updated, error: updErr } = await db
      .from("matches")
      .update({ status: "canceled" })
      .eq("id", id)
      .eq("status", "pending")
      .select("id");
    if (updErr) throw updErr;
    if (!updated?.length) return jsonError("這場比賽的狀態剛被改過，請重新整理後再試", 409);

    await advanceBracket(db, match.tournament_id);
    return NextResponse.json({ ok: true, stage: match.stage });
  } catch (e) {
    console.error("match cancel failed", e);
    return jsonError(errorText(e), 500);
  }
}

/**
 * Restore a canceled match back to 'pending'. The inverse of DELETE above.
 * No PIN: putting a match back on the schedule is non-destructive, and this
 * is the recovery path for an accidental cancel — gating it behind the same
 * PIN as the destructive action would only slow down fixing a mistake.
 *
 * A restored group match reopens its group, so knockout slots already filled
 * from that group's standings are cleared (planUnfills), and the restore is
 * refused if one of those matches has already started.
 */
export async function PATCH(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const guard = await unlockedAdminOr();
    if ("response" in guard) return guard.response;
    const { id } = await params;
    const db = supabaseAdmin();

    const { data: match, error: qErr } = await db
      .from("matches")
      .select("id, status, stage, tournament_id")
      .eq("id", id)
      .maybeSingle();
    if (qErr) throw qErr;
    if (!match) return jsonError("找不到這場比賽", 404);
    if (match.status !== "canceled") {
      return jsonError(`只能還原已取消的比賽（目前狀態：${match.status}）`, 400);
    }

    const plan = planUnfills(await readFillMatches(db, match.tournament_id), id);
    if (plan.blocked.length > 0) return jsonError(unfillBlockedMessage(plan.blocked), 409);

    const { data: updated, error: updErr } = await db
      .from("matches")
      .update({ status: "pending" })
      .eq("id", id)
      .eq("status", "canceled")
      .select("id");
    if (updErr) throw updErr;
    if (!updated?.length) return jsonError("這場比賽的狀態剛被改過，請重新整理後再試", 409);

    await applyUnfills(db, plan.clears);
    await advanceBracket(db, match.tournament_id);
    return NextResponse.json({ ok: true, stage: match.stage });
  } catch (e) {
    console.error("match restore failed", e);
    return jsonError(errorText(e), 500);
  }
}
