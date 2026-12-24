import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { errorText } from "@/lib/auth/guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getCurrentTournament } from "@/lib/db/repository";
import {
  previewTeamReplacement,
  processSubmission,
  processingError,
  recordOutcome,
} from "@/lib/forms/process";
import { sameReplacementPlan } from "@/lib/forms/teamForm";
import { findAdminByPin } from "@/lib/auth/pin";
import { clientIp, tryRateLimit } from "@/lib/rateLimit";
import { FORCEABLE_REASONS, STUCK_AFTER_MS } from "@/lib/forms/review";
import type { FormSubmission } from "@/lib/db/types";

/**
 * The admin's three answers to a review item (D21), plus undo:
 *
 *   apply   → re-run processing, skipping the one check the admin is
 *             overruling (possible_duplicate, email_shared) or simply
 *             retrying (processing_error, stuck). On duplicate_team it
 *             replaces the existing team's roster with this one (D7). Only
 *             offered for FORCEABLE_REASONS. Applying after_deadline also
 *             stamps deadline_waived_at, in the same write as the outcome,
 *             so a later 套用 of whatever the re-run stops at next (or a
 *             retry of an error) doesn't hold it for the deadline again.
 *   ignore  → dismiss. Reversible, so no PIN.
 *   resolve → "I fixed this by hand" (e.g. added the player myself).
 *   reopen  → put an ignored item back on the list.
 *   preview → for duplicate_team: what 以新名單取代 would keep, add and
 *             remove. Read-only.
 *
 * Applying duplicate_team deletes the registrations of members no longer on
 * the roster — irreversible — so like the other such actions it needs the
 * admin's PIN (rate-limited), and the plan the admin confirmed (the emails
 * kept / added / removed, as preview showed them) must still be what the
 * replace would do; if the roster moved in between, 409 and nothing changes.
 *
 * None of these delete anything; the submission row is the record of what
 * arrived and stays until "start new season" clears the year.
 */

const Body = z.object({
  action: z.enum(["apply", "ignore", "resolve", "reopen", "preview"]),
  pin: z.string().min(4).max(32).optional(),
  expected: z
    .object({
      kept: z.array(z.string()),
      added: z.array(z.string()),
      removed: z.array(z.string()),
    })
    .optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const sess = await getAdminSession();
  if (!sess.adminId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (sess.locked) {
    return NextResponse.json({ error: "locked" }, { status: 403 });
  }

  try {
    const { id } = await params;
    const { action, pin, expected } = Body.parse(await req.json());
    const db = supabaseAdmin();

    const { data, error } = await db
      .from("form_submissions")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      return NextResponse.json({ error: "找不到這筆送出紀錄" }, { status: 404 });
    }
    const sub = data as FormSubmission;
    const now = new Date().toISOString();
    const stuck =
      sub.status === "received" &&
      Date.now() - new Date(sub.received_at).getTime() > STUCK_AFTER_MS;
    const open = sub.status === "needs_review" || stuck;

    if (action === "reopen") {
      if (sub.status !== "ignored") {
        return NextResponse.json({ error: "只有已忽略的項目可以復原" }, { status: 409 });
      }
      const { error: e } = await db
        .from("form_submissions")
        .update({
          status: "needs_review",
          review_reason: sub.review_reason ?? "reopened",
          // deadline_waived_at stays: the admin already accepted this late
          // registration, and reopening doesn't undo that.
          resolution: null,
          resolved_by: null,
          resolved_at: null,
        })
        .eq("id", id);
      if (e) throw e;
      return NextResponse.json({ ok: true });
    }

    if (!open) {
      return NextResponse.json({ error: "這筆已經處理過了" }, { status: 409 });
    }

    if (action === "preview") {
      if (sub.review_reason !== "duplicate_team") {
        return NextResponse.json({ error: "只有同一隊重複送出可以預覽取代" }, { status: 409 });
      }
      const preview = await previewTeamReplacement(db, sub);
      if (!preview.ok) {
        return NextResponse.json({ error: preview.outcome.detail }, { status: 409 });
      }
      return NextResponse.json(preview);
    }

    if (action === "ignore" || action === "resolve") {
      const { error: e } = await db
        .from("form_submissions")
        .update({
          status: action === "ignore" ? "ignored" : "applied",
          // A stuck row never got a reason; give it one so the record says
          // why an admin had to step in.
          review_reason: sub.review_reason ?? "stuck",
          resolution: action === "ignore" ? "ignored" : "resolved_manually",
          resolved_by: sess.adminId,
          resolved_at: now,
        })
        .eq("id", id);
      if (e) throw e;
      return NextResponse.json({ ok: true });
    }

    // apply
    const reason = sub.review_reason ?? (stuck ? "stuck" : null);
    if (!reason || !FORCEABLE_REASONS.has(reason)) {
      return NextResponse.json(
        { error: "這個原因無法直接套用，請手動處理後標記完成，或忽略" },
        { status: 409 },
      );
    }
    if (reason === "duplicate_team") {
      if (!pin || !expected) {
        return NextResponse.json(
          { error: "pin_required", message: "取代名單會刪除被移除隊員的報名，請輸入 PIN 確認" },
          { status: 401 },
        );
      }
      if (!(await tryRateLimit(`submission-replace:${clientIp(req)}`, 5, 60))) {
        return NextResponse.json({ error: "嘗試次數過多，請稍後再試" }, { status: 429 });
      }
      const admin = await findAdminByPin(pin);
      if (!admin || admin.id !== sess.adminId) {
        return NextResponse.json({ error: "PIN 不正確" }, { status: 401 });
      }
      const now = await previewTeamReplacement(db, sub);
      if (!now.ok) {
        return NextResponse.json({ error: now.outcome.detail }, { status: 409 });
      }
      if (!sameReplacementPlan(now, expected)) {
        return NextResponse.json(
          { error: "名單在你確認之後有變動，請重新查看要保留、新增、移除的隊員" },
          { status: 409 },
        );
      }
    }
    const tournament = await getCurrentTournament();
    if (!tournament) {
      return NextResponse.json({ error: "尚未建立賽事" }, { status: 409 });
    }
    let outcome;
    try {
      outcome = await processSubmission(db, sub, {
        registrationMode: tournament.registration_mode,
        teamSize: { min: tournament.min_team_size, max: tournament.max_team_size },
        registrationClosesAt: tournament.registration_closes_at,
        overrides: reason,
        deadlineWaived: sub.deadline_waived_at != null,
      });
    } catch (e) {
      outcome = processingError(e);
    }
    // One write for both paths above: on after_deadline it also stamps
    // deadline_waived_at, whether the re-run applied, stopped at another
    // reason, or failed.
    await recordOutcome(db, id, outcome, { by: sess.adminId, how: "applied" }, reason);
    if (outcome.status !== "applied") {
      return NextResponse.json({ error: outcome.detail }, { status: 409 });
    }
    return NextResponse.json({ ok: true, detail: outcome.detail });
  } catch (e) {
    console.error("submissions action failed", e);
    return NextResponse.json({ error: errorText(e) }, { status: 400 });
  }
}
