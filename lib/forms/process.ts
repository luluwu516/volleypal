/**
 * Processing a stored form submission into registrations / waivers (D21).
 *
 * The webhook has already saved the raw submission by the time this runs,
 * so nothing here can lose data: every path ends in an Outcome that the
 * caller writes back onto the form_submissions row. "Can't decide" is
 * `needs_review` with a reason, never an HTTP error and never a silent drop.
 *
 * Admins re-run this from the review list ("套用") with `overrides`: the
 * review reason they are answering, whose check is then skipped (see
 * FORCEABLE_REASONS in ./review). Only that one — 套用 on a processing error
 * still runs every check, so a retry can't quietly overwrite someone. The
 * one exception is the deadline: once an admin has accepted a late
 * registration (form_submissions.deadline_waived_at → `deadlineWaived`),
 * every later run skips that check, so answering the reason the re-run
 * stopped at next (duplicate_team, email_shared) or retrying an error
 * doesn't bring the deadline back.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { FormType, RegistrationMode } from "@/lib/db/types";
import {
  extractRegistration,
  extractWaiver,
  normalizeResponses,
  registrationUpdatePatch,
  sameName,
  type ResponseMap,
} from "./parse";
import {
  extractTeamRegistration,
  teamSizeIssue,
  type ReplacementPlan,
} from "./teamForm";
import { googleResponseId } from "./envelope";
import { submittedAfterDeadline } from "./deadline";
import { formatInTimeZone } from "date-fns-tz";

const APP_TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";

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
  /** Apps Script's "<response id>:<submit ms>", a sheet-row key, or null. */
  form_response_id?: string | null;
}

export interface ProcessContext {
  registrationMode: RegistrationMode;
  /** Roster bounds for team registrations (D7). */
  teamSize: { min: number; max: number };
  /** tournaments.registration_closes_at; null = no deadline check. */
  registrationClosesAt: string | null;
  /**
   * The review reason the admin pressed 套用 on; its check is skipped:
   *   possible_duplicate → add the registration anyway
   *   email_shared       → update the registration with that email anyway
   *   duplicate_team     → replace that team's roster with this one (D7)
   *   after_deadline     → take it even though it was sent after closing
   * Any other reason (processing_error, stuck) is a plain retry.
   */
  overrides?: string;
  /**
   * An admin already accepted this registration although it was late
   * (form_submissions.deadline_waived_at is set): skip the deadline check on
   * every run, whatever `overrides` is. Only the deadline is remembered this
   * way — duplicate_team must be confirmed (preview + PIN) on each apply,
   * and a remembered "replace" would let a plain retry replace a roster.
   */
  deadlineWaived?: boolean;
}

/**
 * Registration forms (individual and team) sent after registration closed
 * are held for an admin instead of written (2026-12 decision): the form is
 * often left open by mistake, and a late entry would otherwise go straight
 * onto the waitlist or the team list. Waivers aren't checked — a late
 * signature is still a signature.
 *
 * Runs after the form itself is checked (wrong form, missing fields) and
 * before any check against existing registrations or teams: a broken form
 * can't be fixed by 照樣加入, so it should say what's actually wrong; and
 * the duplicate / email checks only matter once the admin has decided to
 * take a late entry at all — 照樣加入 then runs them as usual.
 */
function lateOutcome(sub: SubmissionToProcess, ctx: ProcessContext): Outcome | null {
  if (ctx.overrides === "after_deadline" || ctx.deadlineWaived) return null;
  if (!submittedAfterDeadline(sub.submitted_at, sub.received_at, ctx.registrationClosesAt)) return null;
  const sent = sub.submitted_at
    ? fmtWhen(sub.submitted_at)
    : `${fmtWhen(sub.received_at)}（沒有表單的送出時間，用系統收到的時間）`;
  return {
    status: "needs_review",
    reason: "after_deadline",
    detail:
      `送出時間 ${sent}，報名截止時間 ${fmtWhen(ctx.registrationClosesAt)}。` +
      "要收這筆報名請按「照樣加入」，否則忽略。",
  };
}

type DB = SupabaseClient;

const NOT_A_RESPONSE_MAP: Outcome = {
  status: "needs_review",
  reason: "parse_error",
  detail: "送出的內容不是表單回應格式。",
};

/** The stored responses as a ResponseMap, or null if they aren't an object. */
function responsesOf(sub: SubmissionToProcess): ResponseMap | null {
  return sub.responses && typeof sub.responses === "object" && !Array.isArray(sub.responses)
    ? normalizeResponses(sub.responses as Record<string, unknown>)
    : null;
}

export async function processSubmission(
  db: DB,
  sub: SubmissionToProcess,
  ctx: ProcessContext,
): Promise<Outcome> {
  const responses = responsesOf(sub);
  if (!responses) return NOT_A_RESPONSE_MAP;

  switch (sub.form_type) {
    case "registration":
      return processRegistration(db, sub, responses, ctx);
    case "waiver":
      return processWaiver(db, sub, responses);
    case "team_registration":
      return processTeamRegistration(db, sub, responses, ctx);
  }
}

/**
 * Team registration form → team + members, in one transaction
 * (apply_team_submission). Parsing and the roster-size check are here; the
 * checks against existing teams run inside the RPC, under a lock.
 */
async function processTeamRegistration(
  db: DB,
  sub: SubmissionToProcess,
  responses: ResponseMap,
  ctx: ProcessContext,
): Promise<Outcome> {
  if (ctx.registrationMode !== "team") {
    return {
      status: "needs_review",
      reason: "wrong_form_for_mode",
      detail: "這個賽事是個人報名，但收到的是隊伍報名表。",
    };
  }
  const extracted = extractTeamRegistration(responses);
  if (!extracted.ok) {
    return { status: "needs_review", reason: extracted.reason, detail: extracted.detail };
  }
  const team = extracted.team;

  const late = lateOutcome(sub, ctx);
  if (late) return late;

  const { data, error } = await db.rpc("apply_team_submission", {
    p_submission_id: sub.id,
    p_team: team,
    p_replace: ctx.overrides === "duplicate_team",
  });
  if (error) throw error;
  const r = data as TeamRpcResult;
  if (r.status === "needs_review") {
    let detail = r.detail!;
    if (r.reason === "duplicate_team" && r.team_id) {
      // Still a review item, not dropped: the admin decides. But a roster
      // older than the team's current one (a missed row brought in by
      // reconciliation) must say so before anyone presses 以新名單取代.
      const older = await olderThanTeam(db, sub, r.team_id);
      if (older) detail = `${olderRosterNote(older)}。${detail}`;
    }
    return { status: "needs_review", reason: r.reason!, detail };
  }
  if (r.already) return { status: "applied", detail: r.detail ?? "這筆送出已經建立過隊伍" };

  const sizeIssue = teamSizeIssue(team.members.length, ctx.teamSize.min, ctx.teamSize.max);
  if (r.replaced) {
    const parts = [
      `已用新名單取代「${team.name}」：保留 ${r.kept} 人、新增 ${r.added} 人、移除 ${r.removed} 人`,
      r.waivers_unmatched ? `被移除隊員的 ${r.waivers_unmatched} 份 waiver 已改回未配對` : null,
      r.waivers_linked ? `配對 ${r.waivers_linked} 份先填的 waiver` : null,
      r.confirmed ? "這隊已確認付款，確認狀態保留" : null,
      sizeIssue ? `注意：${sizeIssue}` : null,
    ];
    return { status: "applied", detail: parts.filter(Boolean).join("；") };
  }

  const created = `建立隊伍「${team.name}」，${r.members} 位隊員${
    r.waivers_linked ? `，配對 ${r.waivers_linked} 份先填的 waiver` : ""
  }`;
  if (sizeIssue) {
    // Written anyway (2026-12 decision): the admin fixes the roster on the
    // team, then marks this done. Not appliable — that would make a second team.
    return {
      status: "needs_review",
      reason: "team_size_out_of_range",
      detail: `${created}。但${sizeIssue}（${ctx.teamSize.min}–${ctx.teamSize.max} 人），請在後台補人或移除隊員後標記完成。`,
    };
  }
  return { status: "applied", detail: created };
}

/**
 * What 以新名單取代 would do for this duplicate_team submission, without
 * writing anything (apply_team_submission's dry run, so it follows the same
 * rules as the replace itself). `teamId` null means the team it duplicated
 * is gone and a new team would be created instead.
 */
export type ReplacementPreview =
  | ({
      ok: true;
      teamId: string | null;
      teamName: string | null;
      confirmed: boolean;
      waiversUnmatched: number;
      /** Set when this roster was sent before the team's current one. */
      older: OlderRoster | null;
    } & ReplacementPlan)
  | { ok: false; outcome: Outcome };

export async function previewTeamReplacement(
  db: DB,
  sub: SubmissionToProcess,
): Promise<ReplacementPreview> {
  const responses = responsesOf(sub);
  if (!responses) return { ok: false, outcome: NOT_A_RESPONSE_MAP };
  const extracted = extractTeamRegistration(responses);
  if (!extracted.ok) {
    return { ok: false, outcome: { status: "needs_review", reason: extracted.reason, detail: extracted.detail } };
  }
  const { data, error } = await db.rpc("apply_team_submission", {
    p_submission_id: sub.id,
    p_team: extracted.team,
    p_replace: true,
    p_dry_run: true,
  });
  if (error) throw error;
  // Dry-run shape: the lists, not the counts a real replace returns.
  const r = data as Omit<TeamRpcResult, "kept" | "added" | "removed"> & {
    team_name?: string | null;
    kept?: ReplacementPlan["kept"];
    added?: ReplacementPlan["added"];
    removed?: ReplacementPlan["removed"];
  };
  if (r.status !== "preview") {
    return {
      ok: false,
      outcome:
        r.status === "needs_review"
          ? { status: "needs_review", reason: r.reason!, detail: r.detail! }
          : { status: "applied", detail: r.detail ?? "這筆送出已經處理過" },
    };
  }
  return {
    ok: true,
    older: r.team_id ? await olderThanTeam(db, sub, r.team_id) : null,
    teamId: r.team_id ?? null,
    teamName: r.team_name ?? null,
    confirmed: Boolean(r.confirmed),
    waiversUnmatched: r.waivers_unmatched ?? 0,
    kept: r.kept ?? [],
    added: r.added ?? [],
    removed: r.removed ?? [],
  };
}

interface TeamRpcResult {
  status: "applied" | "needs_review" | "preview";
  reason?: string;
  detail?: string;
  team_id?: string;
  already?: boolean;
  created?: boolean;
  replaced?: boolean;
  members?: number;
  kept?: number;
  added?: number;
  removed?: number;
  waivers_linked?: number;
  waivers_unmatched?: number;
  confirmed?: boolean;
}

async function processRegistration(
  db: DB,
  sub: SubmissionToProcess,
  responses: ResponseMap,
  ctx: ProcessContext,
): Promise<Outcome> {
  if (ctx.registrationMode === "team") {
    return {
      status: "needs_review",
      reason: "wrong_form_for_mode",
      detail: "這個賽事是隊伍報名，但收到的是個人報名表。",
    };
  }

  // Re-running a submission that already wrote its registration (套用 on a
  // stuck row whose first run got as far as the insert) must not add a
  // second one: 仍要新增 skips the same-name-and-birthday check below, so
  // without this an email-less registration would be inserted twice. An
  // edit-resubmission also stamps its submission_id on the row it updated.
  const { data: done, error: doneErr } = await db
    .from("registrations")
    .select("id")
    .eq("submission_id", sub.id)
    .limit(1);
  if (doneErr) throw doneErr;
  if (done && done.length > 0) {
    return { status: "applied", detail: "這筆報名已經寫入過" };
  }

  const extracted = extractRegistration(responses);
  if (!extracted.ok) {
    return { status: "needs_review", reason: extracted.reason, detail: extracted.detail };
  }
  const f = extracted.fields;

  const late = lateOutcome(sub, ctx);
  if (late) return late;

  if (f.email) {
    const { data: existing, error } = await db
      .from("registrations")
      .select("id, name, submission_id")
      .eq("tournament_id", sub.tournament_id)
      .eq("email", f.email)
      .maybeSingle();
    if (error) throw error;

    const existingSub = existing ? await submissionRow(db, existing.submission_id) : null;

    if (existing && isOlderSubmission(sub.submitted_at, existingSub?.submitted_at)) {
      // A missed row brought in later by reconciliation, after the person
      // had already resubmitted (2026: the trigger was dead for six weeks,
      // people were told to fill the form again). Updating would roll the
      // registration back to the old answers, whatever the name says.
      // Waivers still attach: they don't depend on which answers win.
      const linked = await linkUnmatchedWaivers(db, sub.tournament_id, existing.id, f.email);
      return {
        status: "applied",
        detail:
          `這筆比既有報名的送出舊（這筆 ${fmtWhen(sub.submitted_at)}，既有報名 ${fmtWhen(existingSub?.submitted_at)}），沒有覆蓋` +
          (linked ? `；配對 ${linked} 份 waiver` : ""),
      };
    }

    if (
      existing &&
      ctx.overrides !== "email_shared" &&
      !sameName(existing.name, f.name) &&
      !sameGoogleResponse(existingSub?.form_response_id, sub)
    ) {
      // Same email, different name, from another response: most likely two
      // people sharing one address (a couple, a parent and child). Updating
      // would silently turn the registered person into the new one, so an
      // admin decides (2026-12 decision). 套用 = update anyway (it was a
      // name change). An edit of the response that made the registration
      // is the same person fixing their name, and just updates.
      return {
        status: "needs_review",
        reason: "email_shared",
        detail:
          `這個 email（${f.email}）已經有人報名：已報名「${existing.name}」，這筆送出的是「${f.name}」。` +
          "如果是同一人改名字，按「照樣更新」；如果是不同的人，請新送出的人改用自己的 email 重新報名，再忽略這筆。",
      };
    }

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
  } else if (f.birthday && ctx.overrides !== "possible_duplicate") {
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
  responses: ResponseMap,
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

  const superseded = await archiveEarlierUnmatchedWaivers(db, sub, now);

  // Unmatched isn't a review item: it shows in the 未配對 waiver list, which
  // is where an admin places it.
  return {
    status: "applied",
    detail:
      (registrationId ? "依 email 配對到報名者" : "找不到對應報名，列入未配對 waiver") +
      (superseded ? `；同一份回覆編輯前的 ${superseded} 份未配對 waiver 已自動忽略（可復原）` : ""),
  };
}

/**
 * Stored submissions (other than `sub`) that came from the same Google
 * response as `sub` — its earlier versions, before the respondent edited it.
 * Matched on the exact response id: LIKE alone would treat the `_` that
 * Google ids contain as a wildcard.
 */
async function earlierVersionsOf(db: DB, sub: SubmissionToProcess): Promise<string[]> {
  const rid = googleResponseId(sub.form_response_id);
  if (!rid) return [];
  const { data, error } = await db
    .from("form_submissions")
    .select("id, form_response_id")
    .eq("tournament_id", sub.tournament_id)
    .like("form_response_id", `${rid}:%`)
    .neq("id", sub.id);
  if (error) throw error;
  return (data ?? [])
    .filter((r) => googleResponseId(r.form_response_id as string | null) === rid)
    .map((r) => r.id as string);
}

export interface OlderRoster {
  /** When this submission was sent. */
  submittedAt: string;
  /** When the submission behind the team's current roster was sent. */
  currentSubmittedAt: string;
}

/** Whether `sub` was sent before the submission the team's roster came from. */
async function olderThanTeam(db: DB, sub: SubmissionToProcess, teamId: string): Promise<OlderRoster | null> {
  const { data: team, error } = await db.from("teams").select("submission_id").eq("id", teamId).maybeSingle();
  if (error) throw error;
  const current = await submissionRow(db, (team as { submission_id: string | null } | null)?.submission_id);
  if (!isOlderSubmission(sub.submitted_at, current?.submitted_at)) return null;
  return { submittedAt: sub.submitted_at!, currentSubmittedAt: current!.submitted_at! };
}

export const olderRosterNote = (o: OlderRoster) =>
  `這份名單比目前的隊伍名單舊（送出時間 ${fmtWhen(o.submittedAt)}，目前名單 ${fmtWhen(o.currentSubmittedAt)}）`;

/** The stored submission a registration or team was last written from. */
async function submissionRow(
  db: DB,
  submissionId: string | null | undefined,
): Promise<{ submitted_at: string | null; form_response_id: string | null } | null> {
  if (!submissionId) return null;
  const { data, error } = await db
    .from("form_submissions")
    .select("submitted_at, form_response_id")
    .eq("id", submissionId)
    .maybeSingle();
  if (error) throw error;
  return (data as { submitted_at: string | null; form_response_id: string | null } | null) ?? null;
}

/** Whether the submission with this form_response_id and `sub` are versions of one Google response. */
function sameGoogleResponse(formResponseId: string | null | undefined, sub: SubmissionToProcess): boolean {
  const rid = googleResponseId(sub.form_response_id);
  return rid !== null && googleResponseId(formResponseId) === rid;
}

/**
 * Whether a submission sent at `incoming` is older than the one the current
 * data came from (`current`). Unknown on either side → not older: without
 * both times there's nothing to go on, so the old behavior stands.
 */
export function isOlderSubmission(
  incoming: string | null | undefined,
  current: string | null | undefined,
): boolean {
  if (!incoming || !current) return false;
  const a = Date.parse(incoming);
  const b = Date.parse(current);
  return Number.isFinite(a) && Number.isFinite(b) && a < b;
}

const fmtWhen = (iso: string | null | undefined) =>
  iso ? formatInTimeZone(new Date(iso), APP_TZ, "yyyy/MM/dd HH:mm") : "時間不明";

/**
 * A waiver response the signer edited (say, to fix a mistyped email)
 * arrives as a new waiver. The earlier version, if it never matched anyone,
 * would sit in the 未配對 list as a stray only the admin can clear, so it is
 * archived (2026-12 decision; 復原 brings it back). A matched earlier
 * version is left alone: it is somebody's signature, and taking it away
 * is an admin's call. Returns how many were archived.
 */
async function archiveEarlierUnmatchedWaivers(
  db: DB,
  sub: SubmissionToProcess,
  now: string,
): Promise<number> {
  const earlier = await earlierVersionsOf(db, sub);
  if (earlier.length === 0) return 0;
  const { data, error } = await db
    .from("waivers")
    .update({ archived_at: now })
    .in("submission_id", earlier)
    .is("registration_id", null)
    .is("archived_at", null)
    .select("id");
  if (error) throw error;
  return data?.length ?? 0;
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

/**
 * The form_submissions patch that records an outcome. `resolution` is set
 * when an admin's 套用 produced it; `appliedReason` is the reason they
 * applied. Applying after_deadline stamps deadline_waived_at in the same
 * write as the status, whatever the outcome — applied, another review
 * reason, or a processing error — so the acceptance can't be lost between
 * two writes, and every later run skips the deadline.
 */
export function outcomePatch(
  outcome: Outcome,
  resolution?: { by: string; how: "applied" },
  appliedReason?: string,
  now: string = new Date().toISOString(),
): Record<string, unknown> {
  const waived = appliedReason === "after_deadline" ? { deadline_waived_at: now } : {};
  return outcome.status === "applied"
    ? {
        status: "applied",
        review_detail: outcome.detail,
        ...(resolution && {
          resolution: resolution.how,
          resolved_by: resolution.by,
          resolved_at: now,
        }),
        ...waived,
      }
    : {
        status: "needs_review",
        review_reason: outcome.reason,
        review_detail: outcome.detail,
        ...waived,
      };
}

/** Write an outcome back onto its submission row (see outcomePatch). */
export async function recordOutcome(
  db: DB,
  submissionId: string,
  outcome: Outcome,
  resolution?: { by: string; how: "applied" },
  appliedReason?: string,
) {
  const patch = outcomePatch(outcome, resolution, appliedReason);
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
