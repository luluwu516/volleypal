/**
 * Store first, process second (D21) — the one path every form submission
 * takes into the database, whoever brings it: the Apps Script webhook, the
 * reconciliation's one-click import, or an admin pasting a sheet row (D9).
 *
 *   1. Insert into form_submissions exactly as given. A duplicate
 *      form_response_id (Apps Script retrying, a row imported twice) is
 *      reported as such and nothing else happens.
 *   2. Process into registrations / teams / waivers — unless the caller
 *      already knows the outcome (the webhook's unparseable body).
 *   3. Record the outcome on the row. If that write fails the row stays
 *      'received' and surfaces as 處理中斷 in the review list.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { FormType, Tournament } from "@/lib/db/types";
import { processSubmission, processingError, recordOutcome, type Outcome } from "./process";

export interface IngestInput {
  formType: FormType;
  formResponseId: string | null;
  submittedAt: string | null;
  responses: unknown;
  /** Skip processing and record this instead (e.g. parse_error). */
  presetOutcome?: Outcome;
}

export type IngestResult =
  | { duplicate: true }
  | { duplicate: false; submissionId: string; outcome: Outcome };

/** Thrown when the submission couldn't even be stored — the only failure worth a retry. */
export class StoreFailed extends Error {}

export async function ingestSubmission(
  db: SupabaseClient,
  tournament: Pick<
    Tournament,
    "id" | "registration_mode" | "min_team_size" | "max_team_size" | "registration_closes_at"
  >,
  input: IngestInput,
): Promise<IngestResult> {
  const { data: stored, error: storeErr } = await db
    .from("form_submissions")
    .insert({
      tournament_id: tournament.id,
      form_type: input.formType,
      form_response_id: input.formResponseId,
      submitted_at: input.submittedAt,
      responses: input.responses,
    })
    .select("id, tournament_id, form_type, responses, submitted_at, received_at, form_response_id")
    .single();
  if (storeErr) {
    if (storeErr.code === "23505") return { duplicate: true };
    console.error("ingest: store failed", storeErr);
    throw new StoreFailed(storeErr.message);
  }

  let outcome: Outcome;
  if (input.presetOutcome) {
    outcome = input.presetOutcome;
  } else {
    try {
      outcome = await processSubmission(db, stored, {
        registrationMode: tournament.registration_mode,
        teamSize: { min: tournament.min_team_size, max: tournament.max_team_size },
        registrationClosesAt: tournament.registration_closes_at,
      });
    } catch (e) {
      console.error("ingest: processing failed", e);
      outcome = processingError(e);
    }
  }

  try {
    await recordOutcome(db, stored.id, outcome);
  } catch (e) {
    console.error("ingest: could not record outcome", e);
  }
  return { duplicate: false, submissionId: stored.id, outcome };
}
