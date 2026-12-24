/**
 * Domain types mirroring the Supabase schema. Hand-written (not generated)
 * because the schema is small and stable for Phase 1. If it grows, switch
 * to `supabase gen types typescript`.
 */

import type { KnockoutRound, Source, Tier, TierOption } from "../tournamentFormat";

export type TournamentMode = "classic" | "zodiac";
/** Classification × mode (D14, D15, D23); lib/classifiers decomposes it. */
export type GroupingStrategy =
  | "balanced"
  | "zodiac_together"
  | "zodiac_mixed"
  | "mbti_together"
  | "mbti_mixed"
  | "chinese_zodiac_together"
  | "chinese_zodiac_mixed"
  | "blood_type_together"
  | "blood_type_mixed";
export type BloodType = "A" | "B" | "O" | "AB";
/** D8: who max_non_taiwanese applies to. */
export type NonTaiwaneseScope = "none" | "tournament" | "team";
export type ElementType = "fire" | "earth" | "air" | "water";
export type MbtiTemperament = "NF" | "NT" | "SJ" | "SP";
export type MbtiTypeCode =
  | "INTJ" | "INTP" | "ENTJ" | "ENTP"
  | "INFJ" | "INFP" | "ENFJ" | "ENFP"
  | "ISTJ" | "ISFJ" | "ESTJ" | "ESFJ"
  | "ISTP" | "ISFP" | "ESTP" | "ESFP";
export type GenderType = "male" | "female" | "other";
export type PositionType =
  | "setter"
  | "outside"
  | "middle"
  | "opposite"
  | "libero"
  | "any";
export type MatchStage = "group" | "knockout";
export type MatchStatus = "pending" | "live" | "finished" | "canceled";
/** matches.group_label: "A" … "D" (D11). Text in the DB, checked by regex. */
export type GroupLabel = string;
export type AnnouncementLevel = "info" | "warn" | "urgent";

// ---- v2 ----
export type RegistrationMode = "individual" | "team";
export type FormType = "registration" | "team_registration" | "waiver";
export type SubmissionStatus = "received" | "applied" | "needs_review" | "ignored";
export type WaiverMatchMethod = "auto_email" | "manual";

/** Every form POST, stored before processing (D21). */
export interface FormSubmission {
  id: string;
  tournament_id: string;
  form_type: FormType;
  form_response_id: string | null;
  submitted_at: string | null;
  received_at: string;
  responses: unknown;
  status: SubmissionStatus;
  review_reason: string | null;
  review_detail: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution: string | null;
  /** When an organizer accepted this registration although it was sent
   *  after registration closed (照樣加入, 0008). Later re-runs skip the
   *  deadline check. Null = not accepted, or never late. */
  deadline_waived_at: string | null;
}

/** One waiver signature, matched or not (D10). */
/** An `admins` row as the app passes it around — never with pin_hash. */
export interface Admin {
  id: string;
  name: string;
  /** Set when disabled (D18). Disabled admins can't log in, and their open
   *  sessions stop working on the next request. */
  disabled_at: string | null;
  created_at: string;
}

export interface Waiver {
  id: string;
  tournament_id: string;
  submission_id: string | null;
  email: string | null;
  name: string | null;
  signed_at: string;
  registration_id: string | null;
  match_method: WaiverMatchMethod | null;
  matched_by: string | null;
  matched_at: string | null;
  archived_at: string | null;
  archived_by: string | null;
  created_at: string;
}

export interface Tournament {
  id: string;
  name: string;
  year: number;
  mode: TournamentMode;
  registration_mode: RegistrationMode;
  registration_opens_at: string | null;
  registration_closes_at: string | null;
  match_day_date: string | null;
  /** "HH:MM:SS" as Postgres returns a `time`; null = 09:00. */
  day_starts_at: string | null;
  grouping_strategy: GroupingStrategy;
  /** Even, 4-16. Null only for a row predating the column — treat as 8. */
  num_teams: number | null;
  group_rounds: number | null;
  teams_public_at: string | null;
  num_courts: number;
  match_duration_min: number;
  group_stage_time_limit_min: number | null;
  max_active_participants: number;
  max_non_taiwanese: number;
  non_taiwanese_scope: NonTaiwaneseScope;
  /** Team mode (D7): roster bounds, checked on submit, confirm and admin edits. */
  min_team_size: number;
  max_team_size: number;
  allow_player_broadcast: boolean;
  /** 2 or 4 (D11). */
  num_groups: number;
  /** D19, validated by TierOptionsSchema. Not listed = played, with 3rd place. */
  tier_options: TierOption[];
  /** D24 step 6: organizer-decided orders, one per tie, best first. Read
   *  through tieOrdersOf() (Zod), not directly. */
  tie_orders: unknown;
  rules_doc_url: string | null;
  registration_form_url: string | null;
  waiver_url: string | null;
  /** D9: response spreadsheets read by reconciliation. The registration one
   *  is the team form's in team mode (one deployment, one mode). */
  registration_sheet_id: string | null;
  waiver_sheet_id: string | null;
  venue_address: string | null;
  venue_transport: string | null;
  venue_nearby: string | null;
  venue_lunch_options: string | null;
  venue_drink_options: string | null;
  dinner_venue_name: string | null;
  dinner_venue_address: string | null;
  /** D25: a key of THEME_COLORS (lib/theme.ts); read it through themeOf(). */
  theme_color: string;
  created_at: string;
}

export interface Registration {
  id: string;
  tournament_id: string;
  name: string;
  preferred_name: string | null;
  gender: GenderType | null;
  birthday: string | null;
  position: PositionType;
  skill_level: number | null;
  mbti: MbtiTypeCode | null;
  /** D23, optional on the form; null = didn't know or didn't answer. */
  blood_type: BloodType | null;
  phone: string | null;
  email: string | null;
  is_taiwanese: boolean;
  is_active: boolean;
  confirmed_by: string | null;
  confirmed_at: string | null;
  submission_id: string | null;
  created_at: string;
}

export interface Team {
  id: string;
  tournament_id: string;
  name: string;
  color: string | null;
  element: ElementType | null;
  temperament: MbtiTemperament | null;
  captain_registration_id: string | null;
  seed: number | null;
  /** Team mode (D7): the team form submission that created it. */
  submission_id: string | null;
  /** Team mode (D7): payment confirmed for the whole team. */
  confirmed_by: string | null;
  confirmed_at: string | null;
  created_at: string;
}

export interface Match {
  id: string;
  tournament_id: string;
  // D20: position. Group matches: stage + group_label. Knockout: stage +
  // tier + round. slot is 1-based within the group or (tier, round).
  stage: MatchStage;
  group_label: GroupLabel | null;
  tier: Tier | null;
  round: KnockoutRound | null;
  slot: number;
  court: number | null;
  scheduled_at: string | null;
  team_a_id: string | null;
  team_b_id: string | null;
  /** Knockout: where each team comes from (D20). Validate with SourceSchema
   *  before trusting the shape; display via lib/matchLabels. */
  team_a_from: Source | null;
  team_b_from: Source | null;
  referee_from: Source | null;
  status: MatchStatus;
  serving_team_id: string | null;
  winner_team_id: string | null;
  referee_team_id: string | null;
  started_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MatchSet {
  match_id: string;
  set_no: number;
  score_a: number;
  score_b: number;
  finished_at: string | null;
  updated_at: string;
}

export type AnnouncementSource = "admin" | "player";

export interface Announcement {
  id: string;
  tournament_id: string;
  body: string;
  level: AnnouncementLevel;
  source: AnnouncementSource;
  created_at: string;
  expires_at: string | null;
}

/** An announcement as pages and the poll get it (listAnnouncements). */
export type AnnouncementItem = Omit<Announcement, "tournament_id">;

/** D25: the cup's logo, at most one per tournament. `data` is base64. */
export interface TournamentLogo {
  tournament_id: string;
  mime: "image/png" | "image/jpeg" | "image/webp";
  data: string;
  updated_at: string;
}
