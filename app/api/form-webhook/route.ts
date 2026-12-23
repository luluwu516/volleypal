import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getCurrentTournament } from "@/lib/db/repository";
import { normalizeResponses } from "@/lib/forms/parse";
import type { Outcome } from "@/lib/forms/process";
import { ingestSubmission, StoreFailed } from "@/lib/forms/ingest";
import type { FormType } from "@/lib/db/types";

/**
 * Receives Google Form submissions from Apps Script triggers.
 * Auth: `Authorization: Bearer <FORM_WEBHOOK_SHARED_SECRET>`.
 *
 * Store first, process second (D21):
 *
 *   1. Save the submission to form_submissions exactly as received. If this
 *      fails the response is 5xx and Apps Script retries — the only failure
 *      that should make it retry, since nothing was kept.
 *   2. Process it into registrations / waivers, and write the outcome back
 *      onto the row: applied, or needs_review with a reason.
 *   3. Answer 200 either way. Once stored, the submission is safe and an
 *      admin handles whatever went wrong; a retry would only resend what we
 *      already have.
 *
 * A body that doesn't parse is still stored (as parse_error), so a form or
 * script misconfiguration shows up in the admin review list instead of only
 * in Apps Script's execution log.
 *
 * The tournament comes from this database, not the payload. Each deployment
 * has exactly one tournament row (D1), so the payload's tournament_id is
 * redundant — and trusting it would turn a stale Apps Script property (say,
 * after a database rebuild issued a new UUID) into every submission failing.
 */

const Envelope = z.object({
  tournament_id: z.string().optional(),
  submitted_at: z.string().optional(),
  // A string, not the enum: an unrecognised type should still store (as a
  // review item), not fail the whole envelope.
  form_type: z.string().optional(),
  form_response_id: z.string().min(1).optional(),
  responses: z.record(z.string(), z.unknown()),
});

const FORM_TYPES = new Set<string>(["registration", "team_registration", "waiver"]);

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function validDate(s: string | undefined): string | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export async function POST(req: Request) {
  const secret = process.env.FORM_WEBHOOK_SHARED_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const raw: unknown = await req.json().catch(() => undefined);

  const tournament = await getCurrentTournament().catch((e: unknown) => {
    console.error("form-webhook: tournament lookup failed", e);
    return undefined;
  });
  if (tournament === undefined) {
    return NextResponse.json({ error: "database unavailable" }, { status: 503 });
  }
  if (tournament === null) {
    // Nowhere to attach the submission. 5xx so Apps Script logs the failure
    // and the response stays in the Sheet for reconciliation later.
    return NextResponse.json({ error: "no tournament set up" }, { status: 503 });
  }

  const envelope = Envelope.safeParse(raw);
  const env = envelope.success ? envelope.data : null;
  if (env?.tournament_id && env.tournament_id !== tournament.id) {
    console.warn(
      `form-webhook: payload tournament_id ${env.tournament_id} ≠ ${tournament.id}; ` +
        "using this deployment's tournament. Update the Apps Script TOURNAMENT_ID.",
    );
  }

  // Absent means registration (what v1 scripts sent). An unrecognised value
  // can't go in the enum column, so it's stored as a registration and the
  // review reason records what actually arrived.
  const knownType = env?.form_type === undefined || FORM_TYPES.has(env.form_type);
  const formType: FormType =
    env?.form_type && knownType ? (env.form_type as FormType) : "registration";

  let presetOutcome: Outcome | undefined;
  if (!env) {
    presetOutcome = {
      status: "needs_review",
      reason: "parse_error",
      detail: `無法解析送出內容：${envelope.error?.issues.map((i) => `${i.path.join(".") || "(root)"} ${i.message}`).join("；")}`,
    };
  } else if (!knownType) {
    presetOutcome = {
      status: "needs_review",
      reason: "unknown_form_type",
      detail: `未知的 form_type：${env.form_type}`,
    };
  }

  // Same path as the reconciliation's import and the manual paste (D9).
  let result;
  try {
    result = await ingestSubmission(supabaseAdmin(), tournament, {
      formType,
      formResponseId: env?.form_response_id ?? null,
      submittedAt: validDate(env?.submitted_at),
      responses: env ? normalizeResponses(env.responses) : { _unparsed_body: raw ?? null },
      presetOutcome,
    });
  } catch (e) {
    if (e instanceof StoreFailed) {
      return NextResponse.json({ error: "could not store submission" }, { status: 500 });
    }
    throw e;
  }
  // Apps Script's retry of a POST we already stored.
  if (result.duplicate) return NextResponse.json({ ok: true, duplicate: true });
  const { submissionId, outcome } = result;

  return NextResponse.json({
    ok: true,
    submission_id: submissionId,
    status: outcome.status,
    ...(outcome.status === "needs_review" && { reason: outcome.reason }),
  });
}
