import { NextResponse } from "next/server";
import { z } from "zod";
import { extractSheetId } from "@/lib/google/sheets";
import { errorText, jsonError, unlockedAdminOr } from "@/lib/auth/guard";
import { supabaseAdmin } from "@/lib/supabase/server";
import { MAX_TEAMS, MIN_TEAMS, TierOptionsSchema } from "@/lib/tournamentFormat";
import { GROUPING_STRATEGIES } from "@/lib/classifiers";
import { registrationModeLocked } from "@/lib/registrationMode";
import { hasRegistrationsOrTeams } from "@/lib/db/repository";
import type { GroupingStrategy } from "@/lib/db/types";
import { THEME_KEYS } from "@/lib/theme";
import { isHttpUrl } from "@/lib/optionList";
import { settingsIssue, type SettingsPairs } from "@/lib/tournamentSettings";

// Links on the home page: http(s) only (zod's url() also takes javascript:
// and data:). "" or null clears.
const webUrl = z
  .union([
    z.string().trim().url().refine(isHttpUrl, "連結要以 http:// 或 https:// 開頭"),
    z.literal(""),
  ])
  .nullable()
  .optional();
// Free text shown on the home page; bounded because the tournament row is
// read on every page.
const venueText = z.string().max(4000).nullable().optional();

const Body = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  // D25: a key of the fixed palette.
  theme_color: z.enum(THEME_KEYS).optional(),
  year: z.number().int().min(2000).max(2100).optional(),
  grouping_strategy: z
    .enum(GROUPING_STRATEGIES as [GroupingStrategy, ...GroupingStrategy[]])
    .optional(),
  // Whether the count splits into the groups is checked below against the
  // group count, sent or stored (the column CHECK says the same).
  num_teams: z.number().int().min(MIN_TEAMS).max(MAX_TEAMS).optional(),
  num_groups: z.union([z.literal(2), z.literal(4)]).optional(),
  group_rounds: z.number().int().min(1).max(2).optional(),
  tier_options: TierOptionsSchema.optional(),
  // "HH:MM" from <input type="time">, or null / "" for the 09:00 default.
  day_starts_at: z
    .union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(), z.literal("")])
    .transform((v) => (v === "" ? null : v))
    .optional(),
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
  // Minutes, null = no limit. Same range as the form; the column is a
  // smallint with no CHECK, so anything else would be stored or error out.
  group_stage_time_limit_min: z.number().int().min(0).max(120).nullable().optional(),
  max_active_participants: z.number().int().min(8).max(200).optional(),
  max_non_taiwanese: z.number().int().min(0).max(200).optional(),
  // D8: what max_non_taiwanese caps — nothing, the whole roster (checked on
  // confirm), or each team (a hard limit for 一鍵分隊).
  non_taiwanese_scope: z.enum(["none", "tournament", "team"]).optional(),
  // D6. Frozen once registration opens (checked below against the stored
  // registration_opens_at).
  registration_mode: z.enum(["individual", "team"]).optional(),
  // D7. min ≤ max is checked below against the stored half if only one is sent.
  min_team_size: z.number().int().min(1).max(30).optional(),
  max_team_size: z.number().int().min(1).max(30).optional(),
  allow_player_broadcast: z.boolean().optional(),
  rules_doc_url: webUrl,
  registration_form_url: webUrl,
  waiver_url: webUrl,
  // D9. The id, or the spreadsheet's whole URL (the id is taken out of it
  // below). Empty = not set up.
  registration_sheet_id: z.string().max(300).nullable().optional(),
  waiver_sheet_id: z.string().max(300).nullable().optional(),
  venue_address: venueText,
  venue_transport: venueText,
  venue_nearby: venueText,
  venue_lunch_options: venueText,
  venue_drink_options: venueText,
  dinner_venue_name: venueText,
  dinner_venue_address: venueText,
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const guard = await unlockedAdminOr();
    if ("response" in guard) return guard.response;
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return jsonError("找不到賽事", 404);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return jsonError(
        parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
        400,
      );
    }
    const body = parsed.data;
    for (const field of ["registration_sheet_id", "waiver_sheet_id"] as const) {
      const raw = body[field];
      if (raw === undefined) continue;
      if (raw === null || !raw.trim()) {
        body[field] = null;
        continue;
      }
      const sheetId = extractSheetId(raw);
      if (!sheetId) {
        return jsonError(
          `${field === "waiver_sheet_id" ? "waiver" : "報名表"}的試算表 ID 看起來不對：請貼試算表網址，或網址裡 /spreadsheets/d/ 和 /edit 之間那段`,
          400,
        );
      }
      body[field] = sheetId;
    }
    // One read of the stored values every check below compares against.
    const { data: current, error: curErr } = await supabaseAdmin()
      .from("tournaments")
      .select(
        "registration_mode, registration_opens_at, registration_closes_at, min_team_size, max_team_size, num_teams, num_groups, max_active_participants, max_non_taiwanese",
      )
      .eq("id", id)
      .maybeSingle();
    if (curErr) throw curErr;
    if (!current) return jsonError("找不到賽事", 404);
    // D6: only an actual mode change is refused (and only then are the rows
    // counted) — by the server's clock, the stored opening time and the rows
    // in the database, not by whatever the page believed when it rendered.
    if (
      body.registration_mode !== undefined &&
      body.registration_mode !== current.registration_mode
    ) {
      const lock = registrationModeLocked(
        current.registration_opens_at,
        await hasRegistrationsOrTeams(id),
      );
      if (lock) return jsonError(lock, 409);
    }
    const issue = settingsIssue(body, current as SettingsPairs);
    if (issue) return jsonError(issue, 400);
    if (Object.keys(body).length === 0) return NextResponse.json({ ok: true });
    const { error } = await supabaseAdmin()
      .from("tournaments")
      .update(body)
      .eq("id", id);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("PATCH /api/admin/tournament failed", e);
    return jsonError(`儲存失敗：${errorText(e)}`, 500);
  }
}
