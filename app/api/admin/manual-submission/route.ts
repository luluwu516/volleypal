import { NextResponse } from "next/server";
import { z } from "zod";
import { unlockedAdminOr, errorText, jsonError } from "@/lib/auth/guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getCurrentTournament } from "@/lib/db/repository";
import { sheetsReaderFromEnv, type SheetData } from "@/lib/google/sheets";
import { GoogleSetupError } from "@/lib/google/serviceAccount";
import { ingestSubmission } from "@/lib/forms/ingest";
import { REVIEW_REASON_LABEL } from "@/lib/forms/review";
import { dbEntry, parseTsv, pastedEntry, reconcile } from "@/lib/reconcile";
import { formLabel, formTypeFor } from "@/lib/reconcileRun";
import type { SubmissionStatus } from "@/lib/db/types";
import { submittedAfterDeadline } from "@/lib/forms/deadline";
import { formatInTimeZone } from "date-fns-tz";

const APP_TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";

/**
 * 手動補件 (D9): an admin pastes one row copied from the response sheet,
 * previews how it was read, then submits it through the webhook's own path
 * (store first, then process — lib/forms/ingest). Covers the registration
 * form (the team form in team mode) and the waiver form.
 *
 * Which column is which comes from the sheet's header row: read through the
 * service account when that works, otherwise pasted by the admin too
 * (2026-12 decision) — a broken sheet share is exactly when this is needed.
 *
 * Submit re-parses the same text rather than trusting the preview, and the
 * row's content key is the form_response_id, so the same row can't go in
 * twice (paste after a one-click import included).
 */

const Body = z.object({
  action: z.enum(["preview", "submit"]),
  kind: z.enum(["registration", "waiver"]),
  header: z.string().max(20000).optional(),
  row: z.string().min(1, "請貼上一列資料").max(50000),
});

export async function POST(req: Request) {
  const guard = await unlockedAdminOr();
  if ("response" in guard) return guard.response;
  try {
    const body = Body.parse(await req.json());
    const tournament = await getCurrentTournament();
    if (!tournament) return jsonError("尚未建立賽事", 404);
    const formType = formTypeFor(body.kind, tournament.registration_mode);
    // The sheet is read whenever it can be, even when the admin pasted the
    // header: its time zone is the one the timestamp cell was written in.
    // A sheet owned by a Taiwan Google account is in Asia/Taipei, and
    // reading its timestamps as Los Angeles time puts them 16 hours off.
    const sheetId = body.kind === "waiver" ? tournament.waiver_sheet_id : tournament.registration_sheet_id;
    let reason = `還沒填「${formLabel(formType)}」的回應試算表`;
    let sheet: SheetData | null = null;
    if (sheetId) {
      try {
        sheet = await sheetsReaderFromEnv().read(sheetId);
      } catch (e) {
        if (!(e instanceof GoogleSetupError)) throw e;
        reason = e.message;
      }
    }
    const timeZone = sheet?.timeZone ?? (process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles");

    const pastedHeader = body.header?.trim();
    const headers = pastedHeader ? (parseTsv(pastedHeader)[0] ?? []).map((h) => h.trim()) : (sheet?.headers ?? null);
    const headerSource: "pasted" | "sheet" = pastedHeader ? "pasted" : "sheet";
    if (!headers) {
      return NextResponse.json(
        {
          needHeader: true,
          // The reason is a sentence of its own; drop its full stop before
          // going on, or it reads "…。，所以…".
          reason: `${reason.replace(/[。.]\s*$/, "")}，所以讀不到標題列。請把試算表的第一列（標題列）也複製貼上。`,
        },
        { status: body.action === "preview" ? 200 : 400 },
      );
    }

    const rows = parseTsv(body.row.replace(/\s+$/, "")).filter((r) => r.some((c) => c.trim()));
    if (rows.length !== 1) {
      return jsonError(rows.length === 0 ? "這一列是空的" : `一次只能貼一列（貼上的內容有 ${rows.length} 列）`, 400);
    }
    const parsed = pastedEntry(formType, headers, rows[0], timeZone);
    if (!parsed.entry) return jsonError(parsed.error ?? "無法解析", 400);
    const entry = parsed.entry;

    const db = supabaseAdmin();
    const { data: existing, error: exErr } = await db
      .from("form_submissions")
      .select("id, status, review_reason, submitted_at, responses, form_response_id")
      .eq("tournament_id", tournament.id)
      .eq("form_type", formType);
    if (exErr) throw exErr;
    const warnings = [...parsed.warnings];
    const already = (existing ?? []).some((s) => s.form_response_id === entry.key);
    if (already) warnings.push("這一列已經補入過，不會再建立一次");
    const near = reconcile(
      [entry],
      (existing ?? []).map((s) =>
        dbEntry(formType, s as { id: string; status: SubmissionStatus; review_reason: string | null; submitted_at: string | null; responses: unknown }),
      ),
    ).matched[0];
    if (near && !already) {
      warnings.push(`資料庫已經有同一時間送出的「${near.db.label}」，這一列可能已經收到了，送出前請先確認`);
    }
    // Late registrations are held for review (lib/forms/process): say so
    // before the admin submits, judged the way processing will judge it.
    const closesAt = tournament.registration_closes_at;
    if (body.kind === "registration" && closesAt) {
      const closes = formatInTimeZone(new Date(closesAt), APP_TZ, "yyyy/MM/dd HH:mm");
      if (!entry.submittedAt) {
        warnings.push(`時間戳記讀不懂時會用送出的時間：報名截止（${closes}）後送出的，會列入待處理`);
      } else if (submittedAfterDeadline(entry.submittedAt, new Date().toISOString(), closesAt)) {
        warnings.push(`這一列在報名截止（${closes}）後送出，會列入待處理`);
      }
    }

    if (body.action === "preview") {
      return NextResponse.json({
        formType,
        formLabel: formLabel(formType),
        headerSource,
        label: entry.label,
        email: entry.email,
        submittedAt: entry.submittedAt,
        // Which zone the pasted timestamp was read in, so an admin can spot
        // an offset when the sheet couldn't be read.
        timeZone,
        timeZoneFromSheet: sheet !== null,
        fields: Object.entries(entry.responses).map(([title, v]) => ({ title, value: v.join(", ") })),
        warnings,
        alreadyImported: already,
      });
    }

    if (already) return jsonError("這一列已經補入過", 409);
    const r = await ingestSubmission(db, tournament, {
      formType,
      formResponseId: entry.key,
      submittedAt: entry.submittedAt,
      responses: entry.responses,
    });
    if (r.duplicate) return jsonError("這一列已經補入過", 409);
    return NextResponse.json({
      submissionId: r.submissionId,
      status: r.outcome.status,
      detail:
        r.outcome.status === "needs_review"
          ? `${REVIEW_REASON_LABEL[r.outcome.reason] ?? r.outcome.reason}：${r.outcome.detail}`
          : r.outcome.detail,
    });
  } catch (e) {
    console.error("manual submission failed", e);
    return jsonError(e instanceof z.ZodError ? (e.issues[0]?.message ?? "請求格式不正確") : errorText(e), 400);
  }
}
