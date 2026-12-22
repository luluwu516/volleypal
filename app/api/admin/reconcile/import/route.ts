import { NextResponse } from "next/server";
import { z } from "zod";
import { unlockedAdminOr, errorText, jsonError } from "@/lib/auth/guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getCurrentTournament } from "@/lib/db/repository";
import { sheetsReaderFromEnv } from "@/lib/google/sheets";
import { ingestSubmission } from "@/lib/forms/ingest";
import { REVIEW_REASON_LABEL } from "@/lib/forms/review";
import { runReconcile } from "@/lib/reconcileRun";

/**
 * 一鍵補入 (D9): bring the sheet rows the trigger never delivered in through
 * the webhook's own path (store first, then process — lib/forms/ingest).
 *
 * The browser names rows by key only; the sheet is read again here and only
 * rows that are still missing are imported, with their content as the sheet
 * has it now. The key becomes the form_response_id, so importing the same
 * row twice (a double tap, two phones) stores it once.
 */

const Body = z.object({
  kind: z.enum(["registration", "waiver"]),
  keys: z.array(z.string().regex(/^sheet:[a-z_]+:[0-9a-f]{16}$/)).min(1).max(200),
});

export async function POST(req: Request) {
  const guard = await unlockedAdminOr();
  if ("response" in guard) return guard.response;
  try {
    const { kind, keys } = Body.parse(await req.json());
    const tournament = await getCurrentTournament();
    if (!tournament) return jsonError("尚未建立賽事", 404);
    const db = supabaseAdmin();
    const run = await runReconcile(db, tournament, kind, sheetsReaderFromEnv);
    if (!run.ok) return jsonError(run.error, 400);

    const wanted = new Set(keys);
    const results = [];
    for (const entry of run.result.missing.filter((s) => wanted.has(s.key))) {
      const r = await ingestSubmission(db, tournament, {
        formType: run.formType,
        formResponseId: entry.key,
        submittedAt: entry.submittedAt,
        responses: entry.responses,
      });
      results.push(
        r.duplicate
          ? { key: entry.key, label: entry.label, status: "duplicate" as const }
          : {
              key: entry.key,
              label: entry.label,
              status: r.outcome.status,
              detail:
                r.outcome.status === "needs_review"
                  ? `${REVIEW_REASON_LABEL[r.outcome.reason] ?? r.outcome.reason}：${r.outcome.detail}`
                  : r.outcome.detail,
            },
      );
      wanted.delete(entry.key);
    }
    // Keys no longer missing: imported meanwhile, or the row changed.
    for (const key of wanted) results.push({ key, label: null, status: "gone" as const });
    return NextResponse.json({ results });
  } catch (e) {
    console.error("reconcile import failed", e);
    return jsonError(e instanceof z.ZodError ? "請求格式不正確" : errorText(e), 400);
  }
}
