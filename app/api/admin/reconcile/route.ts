import { NextResponse } from "next/server";
import { unlockedAdminOr, errorText, jsonError } from "@/lib/auth/guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getCurrentTournament } from "@/lib/db/repository";
import { sheetsReaderFromEnv } from "@/lib/google/sheets";
import { decodeServiceAccountKey } from "@/lib/google/serviceAccount";
import { clientIp, tryRateLimit } from "@/lib/rateLimit";
import { REVIEW_REASON_LABEL } from "@/lib/forms/review";
import { formLabel, runReconcile, type FormKind } from "@/lib/reconcileRun";

/**
 * 與 Google Sheet 對帳 (D9): for the registration form (the team form in team
 * mode) and the waiver form, what's on the response sheet but was never
 * stored (the trigger didn't deliver it), and what was stored but is
 * waiting in the review list. Read-only. Rate-limited because each
 * run makes several Google API calls.
 */
export async function POST(req: Request) {
  const guard = await unlockedAdminOr();
  if ("response" in guard) return guard.response;
  try {
    if (!(await tryRateLimit(`reconcile:${clientIp(req)}`, 10, 60))) {
      return jsonError("對帳太頻繁了，請過一分鐘再試", 429);
    }
    const tournament = await getCurrentTournament();
    if (!tournament) return jsonError("尚未建立賽事", 404);

    let serviceAccountEmail: string | null = null;
    try {
      serviceAccountEmail = decodeServiceAccountKey(process.env.GOOGLE_SERVICE_ACCOUNT_KEY).client_email;
    } catch {
      // Reported per form below, with the fix.
    }

    const db = supabaseAdmin();
    const kinds: FormKind[] = ["registration", "waiver"];
    const forms = [];
    for (const kind of kinds) {
      const run = await runReconcile(db, tournament, kind, sheetsReaderFromEnv);
      if (!run.ok) {
        forms.push({ kind, formType: run.formType, label: formLabel(run.formType), ok: false, error: run.error, setup: run.setup });
        continue;
      }
      const r = run.result;
      forms.push({
        kind,
        formType: run.formType,
        label: formLabel(run.formType),
        ok: true,
        sheetTitle: run.sheetTitle,
        counts: r.counts,
        matched: r.matched.length,
        extra: r.extra.length,
        ignored: r.ignored,
        duplicateContentRows: r.duplicateContent.map((s) => s.rowNumber),
        missing: r.missing.map((s) => ({
          key: s.key,
          rowNumber: s.rowNumber,
          submittedAt: s.submittedAt,
          label: s.label,
          email: s.email,
        })),
        notApplied: r.notApplied.map((d) => ({
          id: d.id,
          status: d.status,
          reason: d.review_reason,
          reasonLabel:
            d.status === "received"
              ? "處理中斷"
              : (REVIEW_REASON_LABEL[d.review_reason ?? ""] ?? d.review_reason ?? "待處理"),
          label: d.label,
          email: d.email,
          submittedAt: d.submitted_at,
        })),
      });
    }
    return NextResponse.json({ serviceAccountEmail, forms, checkedAt: new Date().toISOString() });
  } catch (e) {
    console.error("reconcile failed", e);
    return jsonError(errorText(e), 500);
  }
}
