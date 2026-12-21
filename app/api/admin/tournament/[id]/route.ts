import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";

const Body = z.object({
  name: z.string().min(1).max(120).optional(),
  year: z.number().int().min(2000).max(2100).optional(),
  grouping_strategy: z
    .enum(["zodiac_together", "zodiac_mixed", "mbti_together", "mbti_mixed"])
    .optional(),
  // Even only — the format is always two equal groups. Mirrors the CHECK on
  // the column and MIN_TEAMS / MAX_TEAMS in lib/tournamentFormat.ts.
  num_teams: z
    .number()
    .int()
    .min(4)
    .max(16)
    .refine((n) => n % 2 === 0, { message: "num_teams must be even" })
    .optional(),
  group_rounds: z.number().int().min(1).max(2).optional(),
  // ISO 8601 UTC string (from datetime-local converted to UTC on client) or
  // null to unset. Empty string coerces to null so the picker's "clear"
  // button can just send "".
  teams_public_at: z
    .union([z.string().datetime({ offset: true }).nullable(), z.literal("")])
    .transform((v) => (v === "" ? null : v))
    .optional(),
  // This year's dates (D17 clears them at a new season). Same "" → null
  // convention as teams_public_at.
  registration_opens_at: z
    .union([z.string().datetime({ offset: true }).nullable(), z.literal("")])
    .transform((v) => (v === "" ? null : v))
    .optional(),
  registration_closes_at: z
    .union([z.string().datetime({ offset: true }).nullable(), z.literal("")])
    .transform((v) => (v === "" ? null : v))
    .optional(),
  match_day_date: z
    .union([z.iso.date().nullable(), z.literal("")])
    .transform((v) => (v === "" ? null : v))
    .optional(),
  num_courts: z.number().int().min(1).max(8).optional(),
  match_duration_min: z.number().int().min(10).max(180).optional(),
  group_stage_time_limit_min: z.number().int().nullable().optional(),
  max_active_participants: z.number().int().min(8).max(200).optional(),
  max_non_taiwanese: z.number().int().min(0).max(200).optional(),
  allow_player_broadcast: z.boolean().optional(),
  skip_third_place: z.boolean().optional(),
  skip_silver_bracket: z.boolean().optional(),
  skip_silver_third_place: z.boolean().optional(),
  rules_doc_url: z.string().url().nullable().optional().or(z.literal("")),
  registration_form_url: z
    .string()
    .url()
    .nullable()
    .optional()
    .or(z.literal("")),
  waiver_url: z.string().url().nullable().optional().or(z.literal("")),
  venue_address: z.string().nullable().optional(),
  venue_transport: z.string().nullable().optional(),
  venue_nearby: z.string().nullable().optional(),
  venue_lunch_options: z.string().nullable().optional(),
  venue_drink_options: z.string().nullable().optional(),
  dinner_venue_name: z.string().nullable().optional(),
  dinner_venue_address: z.string().nullable().optional(),
});

export async function PATCH(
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
  const { id } = await params;
  const body = Body.parse(await req.json());
  // Cross-field: non-TW sub-cap can never exceed total cap. Read current
  // values for whichever half of the pair the caller didn't send so a PATCH
  // that changes only one is still validated against the other's live value.
  if (
    body.max_active_participants !== undefined ||
    body.max_non_taiwanese !== undefined
  ) {
    const db = supabaseAdmin();
    const { data: current } = await db
      .from("tournaments")
      .select("max_active_participants, max_non_taiwanese")
      .eq("id", id)
      .maybeSingle();
    const nextActive =
      body.max_active_participants ?? current?.max_active_participants ?? 80;
    const nextNonTw =
      body.max_non_taiwanese ?? current?.max_non_taiwanese ?? 10;
    if (nextNonTw > nextActive) {
      return NextResponse.json(
        { error: "非台灣配額不能超過總人數上限" },
        { status: 400 },
      );
    }
  }
  const { error } = await supabaseAdmin()
    .from("tournaments")
    .update(body)
    .eq("id", id);
  if (error) throw error;
  return NextResponse.json({ ok: true });
}
