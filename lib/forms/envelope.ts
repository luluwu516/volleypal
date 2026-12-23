import { z } from "zod";

/**
 * The JSON body Apps Script posts to /api/form-webhook.
 *
 * Every field but `responses` may be missing OR null. Apps Script's
 * getProperty() returns null for an unset property (the team form's script
 * doesn't need TOURNAMENT_ID), and responseId_() returns null for the mocked
 * testOnFormSubmit event. Rejecting null filed every such submission as
 * parse_error — a reason no admin action can apply.
 */
export const Envelope = z.object({
  // Logged only: the server always uses its own tournament (D1).
  tournament_id: z.string().nullish(),
  submitted_at: z.string().nullish(),
  // A string, not the enum: an unrecognised type should still store (as a
  // review item), not fail the whole envelope.
  form_type: z.string().nullish(),
  // Google's response id + ':' + the submission's epoch ms (see
  // google-apps-script/*.gs responseId_). Blank means none: the unique index
  // only skips null, and two blanks would collide as "the same response".
  form_response_id: z
    .string()
    .nullish()
    .transform((s) => s?.trim() || null),
  responses: z.record(z.string(), z.unknown()),
});

export type EnvelopeData = z.infer<typeof Envelope>;
