/**
 * Runs reconciliation (D9) for one form against the database: reads the
 * response sheet, reads that form's stored submissions, and compares them
 * with lib/reconcile. Shared by the check and the one-click import, so the
 * import acts on what it re-reads itself, never on rows the browser sends.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { FormType, SubmissionStatus, Tournament } from "@/lib/db/types";
import { DEVELOPER_KINDS, GoogleSetupError } from "@/lib/google/serviceAccount";
import type { SheetsReader } from "@/lib/google/sheets";
import { dbEntry, reconcile, sheetEntries, type ReconcileResult } from "@/lib/reconcile";

/** The registration form is the team form in team mode (one deployment, one mode). */
export type FormKind = "registration" | "waiver";

export function formTypeFor(kind: FormKind, mode: Tournament["registration_mode"]): FormType {
  if (kind === "waiver") return "waiver";
  return mode === "team" ? "team_registration" : "registration";
}

export function formLabel(formType: FormType): string {
  return formType === "waiver" ? "Waiver" : formType === "team_registration" ? "隊伍報名表" : "報名表";
}

const MANUAL_HINT = "在那之前，可以用下方的手動補件，把試算表的標題列和那一列一起貼上。";

export type FormRun =
  | { ok: true; formType: FormType; sheetTitle: string; result: ReconcileResult }
  | { ok: false; formType: FormType; error: string; setup: boolean };

export async function runReconcile(
  db: SupabaseClient,
  tournament: Tournament,
  kind: FormKind,
  reader: () => SheetsReader,
): Promise<FormRun> {
  const formType = formTypeFor(kind, tournament.registration_mode);
  const sheetId = kind === "waiver" ? tournament.waiver_sheet_id : tournament.registration_sheet_id;
  if (!sheetId) {
    return {
      ok: false,
      formType,
      setup: true,
      error: `還沒填「${formLabel(formType)}」的回應試算表。到「賽事設定」→「規則與表單連結」貼上試算表網址。`,
    };
  }
  try {
    const data = await reader().read(sheetId);
    const { data: rows, error } = await db
      .from("form_submissions")
      .select("id, status, review_reason, submitted_at, received_at, responses, form_response_id")
      .eq("tournament_id", tournament.id)
      .eq("form_type", formType);
    if (error) throw error;
    const result = reconcile(
      sheetEntries(formType, data),
      (rows ?? []).map((r) =>
        dbEntry(formType, r as {
          id: string;
          status: SubmissionStatus;
          review_reason: string | null;
          submitted_at: string | null;
          received_at: string | null;
          responses: unknown;
          form_response_id: string | null;
        }),
      ),
    );
    return { ok: true, formType, sheetTitle: data.title, result };
  } catch (e) {
    if (e instanceof GoogleSetupError) {
      // Until the developer fixes it, the organizer still has manual add.
      const error = DEVELOPER_KINDS.has(e.kind) ? `${e.message}${MANUAL_HINT}` : e.message;
      return { ok: false, formType, error, setup: e.kind !== "network" && e.kind !== "other" };
    }
    throw e;
  }
}
