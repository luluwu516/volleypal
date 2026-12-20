import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getCurrentTournament } from "@/lib/db/repository";
import {
  processSubmission,
  processingError,
  recordOutcome,
} from "@/lib/forms/process";
import { FORCEABLE_REASONS, STUCK_AFTER_MS } from "@/lib/forms/review";
import type { FormSubmission } from "@/lib/db/types";

/**
 * The admin's three answers to a review item (D21), plus undo:
 *
 *   apply   → re-run processing with `force`, overriding the checks a human
 *             can overrule (possible_duplicate) or simply retrying
 *             (processing_error, stuck). Only offered for FORCEABLE_REASONS.
 *   ignore  → dismiss. Reversible, so no PIN.
 *   resolve → "I fixed this by hand" (e.g. added the player myself).
 *   reopen  → put an ignored item back on the list.
 *
 * None of these delete anything; the submission row is the record of what
 * arrived and stays until "start new season" clears the year.
 */

const Body = z.object({
  action: z.enum(["apply", "ignore", "resolve", "reopen"]),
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
    const { action } = Body.parse(await req.json());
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
    const tournament = await getCurrentTournament();
    if (!tournament) {
      return NextResponse.json({ error: "尚未建立賽事" }, { status: 409 });
    }
    let outcome;
    try {
      outcome = await processSubmission(db, sub, {
        registrationMode: tournament.registration_mode,
        force: true,
      });
    } catch (e) {
      outcome = processingError(e);
    }
    await recordOutcome(db, id, outcome, { by: sess.adminId, how: "applied" });
    if (outcome.status !== "applied") {
      return NextResponse.json({ error: outcome.detail }, { status: 409 });
    }
    return NextResponse.json({ ok: true, detail: outcome.detail });
  } catch (e) {
    console.error("submissions action failed", e);
    const message =
      e instanceof Error
        ? e.message
        : typeof e === "object" && e && "message" in e
          ? String((e as { message: unknown }).message)
          : "error";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
