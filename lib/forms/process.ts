/**
 * Processing a stored form submission into registrations / waivers (D21).
 *
 * The webhook has already saved the raw submission by the time this runs,
 * so nothing here can lose data: every path ends in an Outcome that the
 * caller writes back onto the form_submissions row. "Can't decide" is
 * `needs_review` with a reason, never an HTTP error and never a silent drop.
 *
 * Admins re-run this from the review list ("套用") with `force`, which
 * overrides the checks a human can legitimately overrule (see
 * FORCEABLE_REASONS in ./review).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { FormType, RegistrationMode } from "@/lib/db/types";
import {
  extractRegistration,
  extractWaiver,
  normalizeResponses,
  registrationUpdatePatch,
} from "./parse";

export type Outcome =
  | { status: "applied"; detail: string }
  | { status: "needs_review"; reason: string; detail: string };

export interface SubmissionToProcess {
  id: string;
  tournament_id: string;
  form_type: FormType;
  responses: unknown;
  submitted_at: string | null;
  received_at: string;
}

export interface ProcessContext {
  registrationMode: RegistrationMode;
  /** Admin override from the review list. */
  force?: boolean;
}

type DB = SupabaseClient;

export async function processSubmission(
  db: DB,
  sub: SubmissionToProcess,
  ctx: ProcessContext,
): Promise<Outcome> {
  const responses =
    sub.responses && typeof sub.responses === "object" && !Array.isArray(sub.responses)
      ? normalizeResponses(sub.responses as Record<string, unknown>)
      : null;
  if (!responses) {
    return {
      status: "needs_review",
      reason: "parse_error",
      detail: "送出的內容不是表單回應格式。",
    };
  }

  switch (sub.form_type) {
    case "registration":
      return processRegistration(db, sub, responses, ctx);
    case "waiver":
      return processWaiver(db, sub, responses);
    case "team_registration":
      return {
        status: "needs_review",
        reason: "not_supported_yet",
        detail: "隊伍報名表還沒有實作，資料已保存，等功能完成後可以重新套用。",
      };
  }
}

async function processRegistration(
  db: DB,
  sub: SubmissionToProcess,
  responses: ReturnType<typeof normalizeResponses>,
  ctx: ProcessContext,
): Promise<Outcome> {
  if (ctx.registrationMode === "team") {
    return {
      status: "needs_review",
      reason: "wrong_form_for_mode",
      detail: "這個賽事是隊伍報名，但收到的是個人報名表。",
    };
  }

  const extracted = extractRegistration(responses);
  if (!extracted.ok) {
    return { status: "needs_review", reason: extracted.reason, detail: extracted.detail };
  }
  const f = extracted.fields;

  if (f.email) {
    const { data: existing, error } = await db
      .from("registrations")
      .select("id")
      .eq("tournament_id", sub.tournament_id)
      .eq("email", f.email)
      .maybeSingle();
    if (error) throw error;

    if (existing) {
      // An edit-resubmission (or the same person submitting twice). Update
      // in place, but only fields that came back with a value, and never
      // the confirmation state.
      const { error: updErr } = await db
        .from("registrations")
        .update({ ...registrationUpdatePatch(f), submission_id: sub.id })
        .eq("id", existing.id);
      if (updErr) throw updErr;
      const linked = await linkUnmatchedWaivers(db, sub.tournament_id, existing.id, f.email);
      return {
        status: "applied",
        detail: `更新既有報名${linked ? `，並配對 ${linked} 份 waiver` : ""}`,
      };
    }
  } else if (f.birthday && !ctx.force) {
    // No email to key on: same legal name + birthday is very likely the same
    // person resubmitting. Likely, not certain — so a human decides.
    const { data: twin, error } = await db
      .from("registrations")
      .select("id")
      .eq("tournament_id", sub.tournament_id)
      .eq("name", f.name)
      .eq("birthday", f.birthday)
      .maybeSingle();
    if (error) throw error;
    if (twin) {
      return {
        status: "needs_review",
        reason: "possible_duplicate",
        detail: `已有同名同生日的報名（${f.name}，${f.birthday}），而這筆沒有 email 可以確認是不是同一人。`,
      };
    }
  }

  const { data: inserted, error: insErr } = await db
    .from("registrations")
    .insert({
      tournament_id: sub.tournament_id,
      submission_id: sub.id,
      name: f.name,
      preferred_name: f.preferred_name,
      gender: f.gender,
      birthday: f.birthday,
      position: f.position,
      mbti: f.mbti,
      blood_type: f.blood_type,
      email: f.email,
      phone: f.phone,
      is_taiwanese: f.is_taiwanese,
    })
    .select("id")
    .single();
  if (insErr) throw insErr;

  const linked = f.email
    ? await linkUnmatchedWaivers(db, sub.tournament_id, inserted.id, f.email)
    : 0;
  return {
    status: "applied",
    detail: `新增報名${linked ? `，並配對 ${linked} 份先填的 waiver` : ""}`,
  };
}

async function processWaiver(
  db: DB,
  sub: SubmissionToProcess,
  responses: ReturnType<typeof normalizeResponses>,
): Promise<Outcome> {
  // Re-running a submission that already produced its waiver (an admin
  // pressing 套用 on a row whose earlier attempt half-finished) must not
  // create a second one.
  const { data: already, error: alreadyErr } = await db
    .from("waivers")
    .select("id")
    .eq("submission_id", sub.id)
    .maybeSingle();
  if (alreadyErr) throw alreadyErr;
  if (already) return { status: "applied", detail: "這筆 waiver 已經建立過" };

  const w = extractWaiver(responses);
  let registrationId: string | null = null;
  if (w.email) {
    const { data: reg, error } = await db
      .from("registrations")
      .select("id")
      .eq("tournament_id", sub.tournament_id)
      .eq("email", w.email)
      .maybeSingle();
    if (error) throw error;
    registrationId = reg?.id ?? null;
  }

  const now = new Date().toISOString();
  const { error: insErr } = await db.from("waivers").insert({
    tournament_id: sub.tournament_id,
    submission_id: sub.id,
    email: w.email,
    name: w.name,
    // When the player signed, per Google — not when we happened to receive
    // it, which a retry or a re-run would push later.
    signed_at: sub.submitted_at ?? sub.received_at,
    registration_id: registrationId,
    match_method: registrationId ? "auto_email" : null,
    matched_at: registrationId ? now : null,
  });
  if (insErr) throw insErr;

  // Unmatched isn't a review item: it shows in the 未配對 waiver list, which
  // is where an admin places it.
  return {
    status: "applied",
    detail: registrationId ? "依 email 配對到報名者" : "找不到對應報名，列入未配對 waiver",
  };
}

/**
 * Waivers signed before their registration existed (the forms are
 * independent, and people fill the waiver first) attach on email when the
 * registration arrives. Returns how many were linked.
 */
async function linkUnmatchedWaivers(
  db: DB,
  tournamentId: string,
  registrationId: string,
  email: string,
): Promise<number> {
  const { data, error } = await db
    .from("waivers")
    .update({
      registration_id: registrationId,
      match_method: "auto_email",
      matched_at: new Date().toISOString(),
    })
    .eq("tournament_id", tournamentId)
    .eq("email", email)
    .is("registration_id", null)
    .is("archived_at", null)
    .select("id");
  if (error) throw error;
  return data?.length ?? 0;
}

/** Write an outcome back onto its submission row. */
export async function recordOutcome(
  db: DB,
  submissionId: string,
  outcome: Outcome,
  resolution?: { by: string; how: "applied" },
) {
  const patch =
    outcome.status === "applied"
      ? {
          status: "applied",
          review_detail: outcome.detail,
          ...(resolution && {
            resolution: resolution.how,
            resolved_by: resolution.by,
            resolved_at: new Date().toISOString(),
          }),
        }
      : {
          status: "needs_review",
          review_reason: outcome.reason,
          review_detail: outcome.detail,
        };
  const { error } = await db.from("form_submissions").update(patch).eq("id", submissionId);
  if (error) throw error;
}

/** An unexpected failure while processing, as a review item. */
export function processingError(e: unknown): Outcome {
  const message =
    e instanceof Error
      ? e.message
      : typeof e === "object" && e && "message" in e
        ? String((e as { message: unknown }).message)
        : String(e);
  return {
    status: "needs_review",
    reason: "processing_error",
    detail: `處理時發生錯誤：${message}`,
  };
}
