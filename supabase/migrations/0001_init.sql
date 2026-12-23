-- VolleyPal — v2 baseline schema.
--
-- One file that builds a complete database from an empty `public` schema:
-- types, tables, RLS, RPCs. It folds together what v1 split across
-- 0001–0006 plus every v2 schema decision (CLAUDE.md, D1–D22), so a new
-- tournament deployment is "run 0001, then every later file in order".
--
-- From here on this file is FROZEN (CLAUDE.md D3). Schema changes go in new
-- numbered files, each compatible with the previous release of the app, and
-- each recorded in schema_migrations by the migration script.
--
-- Not an upgrade path from v1. v1 databases are rebuilt from scratch (D4);
-- old backups are read by the archive viewer (D5), not imported.
--
-- Single source of truth: Supabase Postgres. Admin auth lives at the Next.js
-- layer (iron-session cookies), not Supabase Auth. Every write goes through a
-- Next.js route using the service role, which bypasses RLS; RLS here only
-- decides what the browser's anon key can read.

create extension if not exists pgcrypto;

-- ============================================================================
-- Grants
-- ============================================================================
--
-- Supabase seeds these on a new project, but `drop schema public cascade`
-- wipes them, and a self-hosted Postgres never had them. Restating them here
-- keeps "run 0001 on a bare schema" sufficient on its own.
--
-- Default privileges apply to every object created BELOW this point, in this
-- file and in later migrations.

grant usage  on schema public to anon, authenticated, service_role;
grant create on schema public to postgres, service_role;

alter default privileges in schema public grant all    on tables    to service_role;
alter default privileges in schema public grant all    on sequences to service_role;
alter default privileges in schema public grant all    on functions to service_role;
alter default privileges in schema public grant select on tables    to anon;

-- ============================================================================
-- Migration bookkeeping (D3)
-- ============================================================================
--
-- One row per migration file applied to this database. scripts/migrate.mts
-- compares this against supabase/migrations/ to find what a given
-- deployment is missing. 0001 records itself at the bottom of this file, so
-- pasting it into the SQL editor by hand leaves the same trace.
--
-- checksum is the SHA-256 of the file as applied. Applied files are frozen;
-- the script flags any whose content no longer matches, which is how an
-- accidental edit to an old migration gets caught. Null when the file was
-- run by hand — the script fills it in on its next run.

create table schema_migrations (
  version text primary key,          -- the file's numeric prefix, e.g. '0001'
  name text,                         -- the rest of the file name
  checksum text,
  applied_at timestamptz not null default now()
);

-- ============================================================================
-- Enums
-- ============================================================================
--
-- Enums are for small, closed sets that describe a CONCEPT and won't grow
-- with the size of a tournament. Anything that scales with the tournament
-- (group letters, number of tiers in use) is data, not an enum value —
-- v1's `match_phase` had to grow a new value per bracket and was replaced
-- for exactly that reason (D20).

-- D6: decided before registration opens, never switched mid-tournament.
create type registration_mode as enum ('individual', 'team');

-- D8: where the non-Taiwanese cap applies.
--   none       → no cap
--   tournament → total across the whole active roster
--   team       → per team; a hard constraint for the balancer in individual
--                mode, a confirm-time check in team mode
create type non_taiwanese_scope as enum ('none', 'tournament', 'team');

-- Individual mode only. A classification × a mode (lib/classifiers):
-- `balanced` (D14) ignores every classification and is the default for new
-- tournaments; the themed strategies are opt-in. D23 adds 生肖三合
-- (chinese_zodiac, from the birthday) and blood type.
create type grouping_strategy as enum (
  'balanced',
  'zodiac_together',
  'zodiac_mixed',
  'mbti_together',
  'mbti_mixed',
  'chinese_zodiac_together',
  'chinese_zodiac_mixed',
  'blood_type_together',
  'blood_type_mixed'
);

create type blood_type as enum ('A', 'B', 'O', 'AB');

create type element_type     as enum ('fire', 'earth', 'air', 'water');
create type mbti_temperament as enum ('NF', 'NT', 'SJ', 'SP');
create type mbti_type as enum (
  'INTJ', 'INTP', 'ENTJ', 'ENTP',
  'INFJ', 'INFP', 'ENFJ', 'ENFP',
  'ISTJ', 'ISFJ', 'ESTJ', 'ESFJ',
  'ISTP', 'ISFP', 'ESTP', 'ESFP'
);
create type gender_type   as enum ('male', 'female', 'other');
create type position_type as enum (
  'setter', 'outside', 'middle', 'opposite', 'libero', 'any'
);

-- D20: a match's place in the tournament is stage + tier + round + slot.
create type match_stage as enum ('group', 'knockout');
-- D12: tiers are formed from bands of group finishing positions. Gold is the
-- top band. Three is the most any supported size produces (12 teams in two
-- groups of six); a tournament uses as many as its group size yields.
create type match_tier  as enum ('gold', 'silver', 'bronze');
-- A two-team tier plays only a 'final'.
create type match_round as enum ('semifinal', 'final', 'third_place');

-- 'canceled' = admin cut this match after generation (venue time ran short,
-- chose to skip a placement game). The row stays so viewers see it was
-- dropped on purpose; ranking and auto-fill treat it as "doesn't exist".
create type match_status as enum ('pending', 'live', 'finished', 'canceled');

create type announcement_level as enum ('info', 'warn', 'urgent');

-- D21
create type form_type as enum ('registration', 'team_registration', 'waiver');
--   received     → stored, not processed yet. A row stuck here means the
--                  process step crashed after the store step succeeded.
--   applied      → written into registrations / teams / waivers
--   needs_review → an admin has to decide; review_reason says why
--   ignored      → an admin looked and dismissed it (reversible)
create type submission_status as enum (
  'received', 'applied', 'needs_review', 'ignored'
);

-- D10: how a waiver came to point at a registration.
create type waiver_match_method as enum ('auto_email', 'manual');

-- ============================================================================
-- tournaments
-- ============================================================================
--
-- One row per deployment, forever (D1). Each year the same row is cleared
-- and reused, so the Apps Script TOURNAMENT_ID never changes and
-- getCurrentTournament() can't pick the wrong row. Enforced below by a
-- unique index on a constant.

create table tournaments (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  year int not null,

  -- ---- Registration ----
  registration_mode registration_mode not null default 'individual',
  registration_opens_at timestamptz,
  registration_closes_at timestamptz,
  -- Individual mode: the cap on the active (confirmed) roster.
  -- Team mode: unused. There is no cap on confirmed teams; the schedule
  -- takes the confirmed teams and num_teams follows their count.
  max_active_participants smallint not null default 80
    check (max_active_participants > 0),
  -- Team mode (D7): roster size bounds, checked on confirm and on every
  -- admin roster edit. Ignored in individual mode.
  min_team_size smallint not null default 6,
  max_team_size smallint not null default 12,
  -- D8. The default is the cap that applies when scope says there is one;
  -- with scope 'none' the number is ignored.
  non_taiwanese_scope non_taiwanese_scope not null default 'none',
  max_non_taiwanese smallint not null default 0 check (max_non_taiwanese >= 0),
  -- D9: Google Sheet IDs of the form response sheets, read by the
  -- reconciliation check through a service account. Null = not set up; the
  -- reconcile button explains what's missing instead of failing. In team
  -- mode registration_sheet_id is the team form's (one deployment, one mode).
  registration_sheet_id text,
  waiver_sheet_id text,

  -- ---- Team building (individual mode) ----
  grouping_strategy grouping_strategy not null default 'balanced',
  teams_public_at timestamptz,          -- null = roster not scheduled to publish

  -- ---- Format (D11, D12, D19) ----
  -- lib/tournamentFormat.ts derives the whole bracket from these. Nothing
  -- about the bracket is enumerated here.
  num_teams smallint not null default 8,
  num_groups smallint not null default 2 check (num_groups in (2, 4)),
  group_rounds smallint not null default 1 check (group_rounds between 1 and 2),
  -- Per-tier options: [{"tier":"silver","play":true,"third_place":false}].
  -- A tier missing from the array uses the defaults (play, with a 3rd-place
  -- match). Gold is always played; its "play" is ignored. Shape is validated
  -- by Zod in the app — the check here only stops a non-array.
  tier_options jsonb not null default '[]'::jsonb
    check (jsonb_typeof(tier_options) = 'array'),
  -- D24 step 6: ties the organizer decided on site (draw, playoff, rock-
  -- paper-scissors), as [["team id", "team id", ...], ...], each best first.
  -- Matched to a tie by its SET of teams, so an entry stops applying by
  -- itself when a corrected score changes who is level. Written only by
  -- set_tie_order(); shape validated by Zod in the app.
  tie_orders jsonb not null default '[]'::jsonb
    check (jsonb_typeof(tie_orders) = 'array'),

  -- ---- Match day ----
  match_day_date date,
  -- First match of the day, for the settings page's estimated end time (D11)
  -- and the schedule generator's default start. Null = 09:00. Kept by 開始
  -- 新一屆 like the other match-day settings.
  day_starts_at time,
  num_courts smallint not null default 2 check (num_courts between 1 and 8),
  match_duration_min smallint not null default 30 check (match_duration_min > 0),
  group_stage_time_limit_min smallint,
  -- Kill switch for the player-side emergency broadcast. Only blocks NEW
  -- sends; existing ones follow the normal announcement lifecycle.
  allow_player_broadcast boolean not null default true,

  -- ---- Public info (home page) ----
  rules_doc_url text,
  registration_form_url text,
  waiver_url text,
  venue_address text,
  venue_transport text,
  venue_nearby text,
  venue_lunch_options text,
  venue_drink_options text,
  dinner_venue_name text,
  dinner_venue_address text,

  -- ---- Branding (D25) ----
  -- One of the fixed palette in lib/theme.ts (each checked for contrast on
  -- the dark background). The logo lives in tournament_logos, not here.
  theme_color text not null default 'orange' check (theme_color in (
    'orange', 'emerald', 'teal', 'sky', 'blue', 'indigo', 'violet', 'pink'
  )),

  created_at timestamptz not null default now(),

  -- Equal groups of at least two. Upper bound 16 leaves room for four groups
  -- of four; the expected maximum is 12.
  constraint tournaments_num_teams_check check (
    num_teams between 4 and 16
    and num_teams % num_groups = 0
    and num_teams / num_groups >= 2
  ),
  constraint tournaments_team_size_check check (
    min_team_size between 1 and 30
    and max_team_size between 1 and 30
    and min_team_size <= max_team_size
  )
);

-- D1: at most one tournament row per database.
create unique index tournaments_single_row on tournaments ((true));

-- ============================================================================
-- tournament_logos (D25)
-- ============================================================================
--
-- The cup's logo, at most one per tournament. A table of its own rather than
-- a column of tournaments: the tournament row is read with select * on
-- every request, the announcement poll included (every phone, every 5 s),
-- and a 270 KB column in it would blow through the database's egress.
--
-- Stored as base64 so it travels in the JSON backup like any other row and
-- the archive viewer can show that year's logo. Pages load it from
-- /api/logo (same origin, so the CSP's img-src 'self' covers it), cached
-- under a URL that carries updated_at.
--
-- The upload route checks the bytes (PNG / JPEG / WebP by signature, never
-- SVG, ≤ 200 KB); the checks here are the backstop.

create table tournament_logos (
  tournament_id uuid primary key references tournaments(id) on delete cascade,
  mime text not null check (mime in ('image/png', 'image/jpeg', 'image/webp')),
  -- base64 of at most 200 KB: ceil(204800 / 3) * 4.
  data text not null check (length(data) between 1 and 273068),
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- admins
-- ============================================================================
--
-- Login is PIN-only: lib/auth/pin.ts compares the PIN against every enabled
-- admin's hash and the match IS the identity. So PINs must be unique — which
-- the database can't enforce over bcrypt hashes; the add/change-PIN
-- endpoints enforce it (D18).
--
-- Admins are disabled, never deleted, so confirmed_by / matched_by /
-- score_edits keep pointing at a name. A disabled admin can't log in, and
-- every write re-checks disabled_at so an existing session dies with it.
-- Not cleared by "start new season" (D17) and not part of the export.

create table admins (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  pin_hash text not null,
  disabled_at timestamptz,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- form_submissions (D21)
-- ============================================================================
--
-- Every form POST the webhook receives is stored here FIRST, as received,
-- and only then processed. Consequences:
--   - a parse failure still leaves a row an admin can see and re-process,
--     instead of the data existing only in the Google Sheet;
--   - reconciliation (D9) can tell "Sheet has it, we never received it"
--     (trigger dead) from "we received it, processing failed";
--   - the admin "to-do" list is just status = 'needs_review'.
-- Holds PII. Service role only. Cleared by "start new season".

create table form_submissions (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  form_type form_type not null,
  -- Google Forms' response ID, sent by Apps Script. Apps Script retries a
  -- failed POST up to 3 times, so the same response can arrive more than
  -- once; the unique index below makes the retry a no-op. Nullable for
  -- admin-entered rows (manual add, D9) that have no Google response.
  form_response_id text,
  -- When the respondent submitted, per Google. received_at is when we got it.
  submitted_at timestamptz,
  received_at timestamptz not null default now(),
  -- The response map exactly as Apps Script sent it.
  responses jsonb not null,
  status submission_status not null default 'received',
  -- Machine-readable reason when status = 'needs_review', e.g.
  -- 'duplicate_team', 'email_in_other_team', 'parse_error'. Text, not enum:
  -- new review cases appear as the app grows, and each one shouldn't need a
  -- migration.
  review_reason text,
  -- Human-readable detail for the admin (the parse error, the other team).
  review_detail text,
  -- Who took the item out of needs_review, and how: 'applied', 'ignored', or
  -- 'resolved_manually' (D21's three admin actions).
  resolved_by uuid references admins(id) on delete set null
    deferrable initially immediate,
  resolved_at timestamptz,
  resolution text,

  -- An item waiting on an admin must say why. Resolved rows keep their
  -- reason, so the converse isn't required.
  constraint form_submissions_review_reason_check check (
    status <> 'needs_review' or review_reason is not null
  )
);
create unique index form_submissions_response_id
  on form_submissions (tournament_id, form_response_id)
  where form_response_id is not null;
create index on form_submissions (tournament_id, status, received_at desc);

-- ============================================================================
-- registrations
-- ============================================================================
--
-- One row per player, in both registration modes. In team mode the rows are
-- created together with their team from the team form, and confirming the
-- team sets is_active on all its members in the same transaction — so
-- "active roster" means the same thing everywhere.
--
-- Waiver status is NOT stored here (D10). A registration has signed iff some
-- non-archived waiver points at it.

create table registrations (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  -- The submission this row came from. Null for rows an admin added by hand
  -- without pasting a sheet row.
  submission_id uuid references form_submissions(id) on delete set null,
  -- Legal / passport-romanised name: identity for admin lookup, and the
  -- fallback key for waiver matching when email isn't reliable.
  name text not null,
  -- Day-to-day nickname. UIs display `preferred_name || name`.
  preferred_name text,
  gender gender_type,
  -- Optional (D14): only the zodiac and 生肖 strategies need it.
  birthday date,
  position position_type not null default 'any',
  -- 1–10, assigned by an admin from the player's D–S self-rating (D16).
  -- Unused in team mode.
  skill_level smallint check (skill_level between 1 and 10),
  -- Optional (D14): only the MBTI strategies need it.
  mbti mbti_type,
  -- Optional (D23): only the blood-type strategies need it. Null = didn't
  -- know or didn't answer; those players are fill-ins when teams are built.
  blood_type blood_type,
  phone text,
  email text,
  -- Default true is deliberate: an unknown nationality under-counts against
  -- the non-Taiwanese cap rather than consuming a reserved slot by accident.
  is_taiwanese boolean not null default true,
  -- Confirmed roster vs waitlist. Individual mode: an admin verifies payment
  -- per player. Team mode: set for every member when the team is confirmed.
  is_active boolean not null default false,
  confirmed_by uuid references admins(id) on delete set null
    deferrable initially immediate,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  -- Also what enforces D7's "one player, one team": a second team form
  -- carrying the same email can't create a second row, and the webhook files
  -- it as needs_review / email_in_other_team instead.
  unique (tournament_id, email)
);
create index on registrations (tournament_id, is_active);

-- ============================================================================
-- teams / team_members
-- ============================================================================

create table teams (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  name text not null,
  color text,
  -- Set by the zodiac / MBTI "together" strategies; null otherwise.
  element element_type,
  temperament mbti_temperament,
  captain_registration_id uuid references registrations(id) on delete set null,
  seed smallint,
  -- Team mode (D7): the team form submission that created it, and the
  -- admin's payment confirmation for the whole team (the captain pays).
  -- Null in individual mode, where confirmation is per player.
  submission_id uuid references form_submissions(id) on delete set null,
  confirmed_by uuid references admins(id) on delete set null
    deferrable initially immediate,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);
create index on teams (tournament_id);

create table team_members (
  team_id uuid not null references teams(id) on delete cascade,
  registration_id uuid not null references registrations(id) on delete cascade,
  primary key (team_id, registration_id)
);
-- A player is on at most one team.
create unique index team_members_one_team on team_members (registration_id);

-- ============================================================================
-- waivers (D10)
-- ============================================================================
--
-- One row per waiver submission, kept whether or not it's matched.
--   registration_id null → unmatched; shown in the 未配對 waiver list
--   registration_id set  → matched, by email automatically or by an admin
-- Unmatching sets registration_id back to null and the row returns to the
-- list — which is how a wrong manual match gets undone, with nothing lost.
-- "Delete" is archiving: archived rows leave the list, can be restored, and
-- don't count as a signature.
--
-- A player may have several rows (they resubmitted); any one non-archived
-- matched row means "signed".

create table waivers (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  submission_id uuid references form_submissions(id) on delete set null,
  -- What the waiver form said, kept for display and for re-matching.
  email text,
  name text,
  signed_at timestamptz not null,
  registration_id uuid references registrations(id) on delete set null,
  match_method waiver_match_method,
  matched_by uuid references admins(id) on delete set null
    deferrable initially immediate,
  matched_at timestamptz,
  archived_at timestamptz,
  archived_by uuid references admins(id) on delete set null
    deferrable initially immediate,
  created_at timestamptz not null default now(),

  -- Matched rows say how; unmatched rows don't.
  constraint waivers_match_consistency check (
    (registration_id is null) = (match_method is null)
  )
);
create index on waivers (tournament_id, registration_id);
create index on waivers (registration_id) where archived_at is null;

-- Deleting a registration nulls registration_id through the FK, which on its
-- own would leave match_method set and trip waivers_match_consistency — so
-- the registration delete would fail. Clearing the match fields here instead
-- sends the waiver back to the 未配對 list: the signature survives the
-- registration, and an admin can match it to whoever re-registers.
create function waivers_clear_match() returns trigger
language plpgsql as $$
begin
  if new.registration_id is null then
    new.match_method := null;
    new.matched_by := null;
    new.matched_at := null;
  end if;
  return new;
end;
$$;

create trigger waivers_clear_match
  before update of registration_id on waivers
  for each row execute function waivers_clear_match();

-- ============================================================================
-- matches
-- ============================================================================
--
-- D20. A match's place in the tournament is structured, and so is where its
-- teams come from. Display text ("A 組 #1", "金級準決賽 1 勝者") is GENERATED
-- from the structure in one function, never stored and never compared —
-- v1 matched on stored label strings, so renaming a label broke bracket
-- advancement.
--
-- Position:
--   stage = 'group'    → group_label set; tier / round null
--   stage = 'knockout' → tier and round set; group_label null
--   slot               → 1-based index within its (group | tier+round), so
--                        "gold semifinal 2" is (knockout, gold, semifinal, 2)
--
-- Sources (team_a_from / team_b_from / referee_from), validated by Zod:
--   {"type":"group_rank", "group":"A", "rank":1}
--   {"type":"winner", "tier":"gold", "round":"semifinal", "slot":1}
--   {"type":"loser",  "tier":"gold", "round":"semifinal", "slot":1}
-- Group matches have teams from the start and no team_*_from. Knockout
-- matches start with null team ids and are filled by one rule: group_rank
-- slots when the group stage finishes, winner/loser slots when the
-- referenced match finishes. Only empty slots are filled, so an admin's
-- manual change survives.
--
-- referee_from (D13): the referee is planned at generation time as a source,
-- and resolved to referee_team_id when that source is known. Null with no
-- referee_team_id = nobody could be planned; the admin is told to assign.

create table matches (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,

  stage match_stage not null,
  group_label text check (group_label ~ '^[A-D]$'),
  tier match_tier,
  round match_round,
  slot smallint not null check (slot >= 1),

  court smallint,
  scheduled_at timestamptz,

  team_a_id uuid references teams(id) on delete set null,
  team_b_id uuid references teams(id) on delete set null,
  team_a_from jsonb,
  team_b_from jsonb,
  referee_team_id uuid references teams(id) on delete set null,
  referee_from jsonb,

  status match_status not null default 'pending',
  serving_team_id uuid references teams(id) on delete set null,
  winner_team_id uuid references teams(id) on delete set null,
  started_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint matches_position_check check (
    (stage = 'group'
      and group_label is not null and tier is null and round is null)
    or
    (stage = 'knockout'
      and group_label is null and tier is not null and round is not null)
  ),
  constraint matches_from_shape_check check (
    (team_a_from  is null or team_a_from->>'type'  in ('group_rank', 'winner', 'loser'))
    and (team_b_from  is null or team_b_from->>'type'  in ('group_rank', 'winner', 'loser'))
    and (referee_from is null or referee_from->>'type' in ('group_rank', 'winner', 'loser'))
  )
);
create index on matches (tournament_id, status);
create index on matches (tournament_id, scheduled_at);
-- A knockout position exists once, so winner/loser sources resolve to
-- exactly one match.
create unique index matches_knockout_position
  on matches (tournament_id, tier, round, slot)
  where stage = 'knockout';

create table match_sets (
  match_id uuid not null references matches(id) on delete cascade,
  set_no smallint not null,
  score_a smallint not null default 0,
  score_b smallint not null default 0,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (match_id, set_no)
);

-- Audit trail for scoring edits.
create table score_edits (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references matches(id) on delete cascade,
  admin_id uuid references admins(id) on delete set null
    deferrable initially immediate,
  set_no smallint,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);
create index on score_edits (match_id, created_at desc);

-- ============================================================================
-- announcements
-- ============================================================================

create table announcements (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references tournaments(id) on delete cascade,
  body text not null,
  level announcement_level not null default 'info',
  -- 'admin' = organizer; 'player' = emergency broadcast from the public
  -- channel. Text so new sources don't need a migration.
  source text not null default 'admin',
  created_at timestamptz not null default now(),
  expires_at timestamptz
);
create index on announcements (tournament_id, created_at desc);
-- The player-broadcast limiter scans the last 30 min of source='player'.
create index on announcements (tournament_id, source, created_at desc);

-- ============================================================================
-- Infrastructure: rate limits, import backups
-- ============================================================================

-- Keyed by caller (IP, admin, match). Service role only.
create table rate_limits (
  key text primary key,
  count int not null default 0,
  reset_at timestamptz not null
);

-- Every import, and every "start new season" (D17), writes the pre-change
-- state here first and aborts if it can't. Not cleared by a new season.
create table import_backups (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  created_by uuid references admins(id) on delete set null,
  reason text,
  payload jsonb not null
);
create index on import_backups (created_at desc);

-- ============================================================================
-- updated_at triggers
-- ============================================================================

create function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger matches_updated_at before update on matches
  for each row execute function set_updated_at();
create trigger match_sets_updated_at before update on match_sets
  for each row execute function set_updated_at();

-- ============================================================================
-- Row-level security
-- ============================================================================
--
-- Public: tournament info, matches, sets, announcements.
-- Time-gated: teams + team_members, once teams_public_at has passed. Server
--   components use the service role, so /admin sees them before that.
-- Private (RLS on, no policies → anon gets nothing): everything with PII or
--   secrets — registrations, form_submissions, waivers, admins, score_edits,
--   rate_limits, import_backups, schema_migrations.

alter table tournaments       enable row level security;
alter table teams             enable row level security;
alter table team_members      enable row level security;
alter table matches           enable row level security;
alter table match_sets        enable row level security;
alter table announcements     enable row level security;
alter table registrations     enable row level security;
alter table form_submissions  enable row level security;
alter table waivers           enable row level security;
alter table admins            enable row level security;
alter table score_edits       enable row level security;
alter table rate_limits       enable row level security;
alter table import_backups    enable row level security;
alter table schema_migrations enable row level security;
-- No policy: served to the public by /api/logo with the service role.
alter table tournament_logos  enable row level security;

create policy "public read tournaments"   on tournaments   for select using (true);
create policy "public read matches"       on matches       for select using (true);
create policy "public read match_sets"    on match_sets    for select using (true);
create policy "public read announcements" on announcements for select using (true);

create policy "public read teams" on teams for select using (
  exists (
    select 1 from tournaments t
    where t.id = teams.tournament_id
      and t.teams_public_at is not null
      and t.teams_public_at <= now()
  )
);
create policy "public read team_members" on team_members for select using (
  exists (
    select 1
    from teams tm
    join tournaments t on t.id = tm.tournament_id
    where tm.id = team_members.team_id
      and t.teams_public_at is not null
      and t.teams_public_at <= now()
  )
);

-- tournaments is public, but the Sheet IDs are an internal detail an
-- anonymous visitor has no use for. Column grants are the only way to hide a
-- column from a role that can read the row.
revoke select on tournaments from anon;
grant select (
  id, name, year, registration_mode, registration_opens_at,
  registration_closes_at, max_active_participants, min_team_size,
  max_team_size, non_taiwanese_scope, max_non_taiwanese, grouping_strategy,
  teams_public_at, num_teams, num_groups, group_rounds, tier_options,
  match_day_date, day_starts_at, num_courts, match_duration_min,
  group_stage_time_limit_min, allow_player_broadcast, rules_doc_url, registration_form_url, waiver_url,
  venue_address, venue_transport, venue_nearby, venue_lunch_options,
  venue_drink_options, dinner_venue_name, dinner_venue_address, theme_color,
  created_at
) on tournaments to anon;

-- ============================================================================
-- RPC: try_rate_limit
-- ============================================================================
--
-- Atomic check-and-increment. True while the caller is under `max_count`
-- for the current window; the window restarts once reset_at has passed.
-- lib/rateLimit.ts fails OPEN if this errors.

create function try_rate_limit(k text, max_count int, window_sec int)
returns boolean
language plpgsql as $$
declare
  current_count int;
begin
  insert into rate_limits (key, count, reset_at)
  values (k, 1, now() + make_interval(secs => window_sec))
  on conflict (key) do update set
    count = case
      when rate_limits.reset_at < now() then 1
      else rate_limits.count + 1
    end,
    reset_at = case
      when rate_limits.reset_at < now() then now() + make_interval(secs => window_sec)
      else rate_limits.reset_at
    end
  returning count into current_count;
  return current_count <= max_count;
end;
$$;

-- Safe to run periodically.
create function purge_stale_rate_limits()
returns void
language sql as $$
  delete from rate_limits where reset_at < now() - interval '1 day';
$$;

-- ============================================================================
-- RPC: disable_admin (D18)
-- ============================================================================
--
-- "Never disable yourself or the last active admin" as a check-then-update in
-- the app has a hole: two admins disabling each other at the same moment both
-- see two active admins, both succeed, and nobody can log in any more. The
-- table lock serialises disables (the mode conflicts with itself), so the
-- second one sees the first one's result.
--
-- Returns 'ok', 'self', 'actor_disabled', 'not_found' (missing or already
-- disabled) or 'last_admin'.

create function disable_admin(target uuid, actor uuid)
returns text
language plpgsql as $$
begin
  if target = actor then
    return 'self';
  end if;
  lock table admins in share row exclusive mode;
  if not exists (select 1 from admins where id = actor and disabled_at is null) then
    return 'actor_disabled';
  end if;
  if not exists (select 1 from admins where id = target and disabled_at is null) then
    return 'not_found';
  end if;
  if (select count(*) from admins where disabled_at is null) <= 1 then
    return 'last_admin';
  end if;
  update admins set disabled_at = now() where id = target;
  return 'ok';
end;
$$;
-- Functions are executable by PUBLIC by default. This one runs with the
-- caller's rights, so RLS would already stop anon; revoke anyway, it has no
-- business being reachable with the public key.
revoke execute on function disable_admin(uuid, uuid) from public, anon, authenticated;

-- ============================================================================
-- RPC: start_new_season (D17)
-- ============================================================================
--
-- Clears the tournament for next year IN PLACE: the row and its id stay (D1),
-- so the Apps Script TOURNAMENT_ID and every link keep working. Replaces
-- scripts/wipe-tournament-data.sql. The route has already verified the PIN
-- and the typed name, and written a snapshot to import_backups.
--
-- p_expected_year is the year the admin saw on the confirmation page. The
-- row is locked and the year compared first, so a double submit or two
-- admins confirming at once clear once and add one year, not two: the second
-- call gets 'stale' and changes nothing.
--
-- Dependencies are enforced here as well as in lib/newSeason.ts: clearing
-- registrations clears teams, clearing teams clears matches.
--
-- Dates are always cleared, never kept: last year's registration window and
-- match day silently carrying over is the mistake this guards against, and
-- a past teams_public_at would publish next year's rosters the moment teams
-- exist. Name, format and match-day settings are always kept (editable in
-- settings); venue info, links, and the theme color and logo (D25) are
-- reset only if asked.
--
-- Returns {"status": "ok" | "stale" | "actor_disabled" | "no_tournament",
--          "year": new year, "deleted": {table: rows}}.

create function start_new_season(
  p_actor uuid,
  p_expected_year int,
  p_clear_registrations boolean,
  p_clear_teams boolean,
  p_clear_matches boolean,
  p_clear_announcements boolean,
  p_reset_venue boolean,
  p_reset_links boolean,
  p_reset_branding boolean,
  p_disable_other_admins boolean
) returns jsonb
language plpgsql as $$
declare
  tid uuid;
  cur_year int;
  n int;
  deleted jsonb := '{}'::jsonb;
begin
  -- Same lock mode as disable_admin, so the two serialise.
  lock table admins in share row exclusive mode;
  if not exists (select 1 from admins where id = p_actor and disabled_at is null) then
    return jsonb_build_object('status', 'actor_disabled');
  end if;

  select id, year into tid, cur_year from tournaments for update;
  if tid is null then
    return jsonb_build_object('status', 'no_tournament');
  end if;
  if cur_year <> p_expected_year then
    return jsonb_build_object('status', 'stale', 'year', cur_year);
  end if;

  p_clear_teams := p_clear_teams or p_clear_registrations;
  p_clear_matches := p_clear_matches or p_clear_teams;

  -- Every DELETE has a WHERE (Supabase's pg_safeupdate). Children first, so
  -- nothing relies on cascade order: matches take match_sets and score_edits;
  -- teams take team_members.
  if p_clear_matches then
    delete from matches where tournament_id = tid;
    get diagnostics n = row_count;
    deleted := deleted || jsonb_build_object('matches', n);
    -- The tie decisions were about those results.
    update tournaments set tie_orders = '[]'::jsonb where id = tid;
  end if;
  if p_clear_teams then
    delete from teams where tournament_id = tid;
    get diagnostics n = row_count;
    deleted := deleted || jsonb_build_object('teams', n);
  end if;
  if p_clear_registrations then
    -- Waivers before registrations, so waivers_clear_match doesn't spend
    -- time unmatching rows that are about to go anyway.
    delete from waivers where tournament_id = tid;
    get diagnostics n = row_count;
    deleted := deleted || jsonb_build_object('waivers', n);
    delete from registrations where tournament_id = tid;
    get diagnostics n = row_count;
    deleted := deleted || jsonb_build_object('registrations', n);
    delete from form_submissions where tournament_id = tid;
    get diagnostics n = row_count;
    deleted := deleted || jsonb_build_object('form_submissions', n);
  end if;
  if p_clear_announcements then
    delete from announcements where tournament_id = tid;
    get diagnostics n = row_count;
    deleted := deleted || jsonb_build_object('announcements', n);
  end if;

  update tournaments set
    year = cur_year + 1,
    registration_opens_at = null,
    registration_closes_at = null,
    match_day_date = null,
    teams_public_at = null
  where id = tid;

  if p_reset_venue then
    update tournaments set
      venue_address = null,
      venue_transport = null,
      venue_nearby = null,
      venue_lunch_options = null,
      venue_drink_options = null,
      dinner_venue_name = null,
      dinner_venue_address = null
    where id = tid;
  end if;
  if p_reset_links then
    update tournaments set
      rules_doc_url = null,
      registration_form_url = null,
      waiver_url = null,
      registration_sheet_id = null,
      waiver_sheet_id = null
    where id = tid;
  end if;
  -- D25: kept by default, like the other settings.
  if p_reset_branding then
    update tournaments set theme_color = 'orange' where id = tid;
    delete from tournament_logos where tournament_id = tid;
  end if;

  if p_disable_other_admins then
    update admins set disabled_at = now()
    where id <> p_actor and disabled_at is null;
    get diagnostics n = row_count;
    deleted := deleted || jsonb_build_object('admins_disabled', n);
  end if;

  return jsonb_build_object('status', 'ok', 'year', cur_year + 1, 'deleted', deleted);
end;
$$;
revoke execute on function start_new_season(
  uuid, int, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean
) from public, anon, authenticated;

-- ============================================================================
-- RPC: apply_team_submission (D7, D21)
-- ============================================================================
--
-- Turns one team registration form submission into a team, its members'
-- registrations and team_members — or, with p_replace, replaces the roster of
-- the team it duplicates. One function call is one transaction: either the
-- whole team is written or nothing is (a half-created team, some members in
-- and some not, is the one outcome that can't be allowed).
--
-- The app has already parsed and validated the form (lib/forms/teamForm):
-- p_team = {"name": text, "members": [{"name", "email" (lower-cased),
-- "phone", "gender", "is_taiwanese", "is_captain"}, …]}, captain first. What
-- needs the current data is decided here, under a lock on the tournament row,
-- so two submissions arriving together can't both pass the checks:
--
--   same team already exists      → needs_review / duplicate_team
--     "same" = same captain email, or the same team name ignoring case and
--     whitespace (2026-12 decision)
--   a member's email already registered elsewhere
--                                 → needs_review / email_in_other_team
--
-- Replacing (p_replace, the admin's 套用 on a duplicate_team item) keeps the
-- team row — its id, so its matches, and its payment confirmation — and
-- matches old and new rosters by email (2026-12 decision):
--   on both     → registration kept (so is its waiver match); name, gender,
--                 nationality updated
--   only new    → registration added; unmatched waivers with its email attach
--   only old    → registration deleted; its waivers are NOT deleted, they go
--                 back to unmatched (waivers_clear_match) for an admin to see
-- New members of a confirmed team are active at once: payment is per team.
--
-- Re-running a submission that already created its team returns 'applied'
-- without writing again.
--
-- p_dry_run (with p_replace) writes nothing and returns what the replace
-- WOULD do — {"status": "preview", "kept": [{name, email, oldName}],
-- "added": [{name, email}], "removed": [{name, email}], …}. Deleting the
-- removed members' registrations can't be undone, so the admin confirms
-- with their PIN after reading exactly this list, and the route runs the
-- dry run again just before replacing to check nothing moved in between.
-- Same function, so the list can't drift from what the replace does.
--
-- Returns {"status": "applied" | "needs_review" | "preview", "reason",
--          "detail", "team_id", "created" | "replaced", counts…}.

create function apply_team_submission(
  p_submission_id uuid,
  p_team jsonb,
  p_replace boolean default false,
  p_dry_run boolean default false
) returns jsonb
language plpgsql as $$
declare
  v_tournament uuid;
  v_name text := btrim(p_team->>'name');
  v_key text := lower(regexp_replace(p_team->>'name', '\s', '', 'g'));
  v_captain_email text := (
    select m->>'email' from jsonb_array_elements(p_team->'members') m
    where (m->>'is_captain')::boolean limit 1
  );
  v_emails text[] := array(select m->>'email' from jsonb_array_elements(p_team->'members') m);
  v_matches uuid[];
  v_team uuid;
  v_confirmed boolean := false;
  v_conflicts text;
  v_member jsonb;
  v_reg uuid;
  v_captain uuid;
  v_linked int := 0;
  v_n int;
  v_kept int := 0;
  v_added int := 0;
  v_removed int := 0;
  v_unmatched int := 0;
begin
  select tournament_id into v_tournament from form_submissions where id = p_submission_id;
  if v_tournament is null then
    raise exception 'submission % not found', p_submission_id;
  end if;
  -- Serialises team submissions for this tournament: the checks below and
  -- the writes after them see the same data.
  perform 1 from tournaments where id = v_tournament for update;

  select id into v_team from teams where submission_id = p_submission_id;
  if v_team is not null then
    return jsonb_build_object('status', 'applied', 'team_id', v_team, 'already', true,
      'detail', '這筆送出已經建立過隊伍');
  end if;

  select array_agg(distinct t.id) into v_matches
  from teams t
  left join registrations c on c.id = t.captain_registration_id
  where t.tournament_id = v_tournament
    and (lower(regexp_replace(t.name, '\s', '', 'g')) = v_key
         or (v_captain_email is not null and c.email = v_captain_email));

  if coalesce(array_length(v_matches, 1), 0) > 1 then
    return jsonb_build_object('status', 'needs_review', 'reason', 'duplicate_team',
      'detail', '隊名或隊長 email 同時符合多支隊伍（'
        || (select string_agg('「' || name || '」', '、' order by name) from teams where id = any(v_matches))
        || '），無法判斷要取代哪一隊，請手動處理。');
  end if;

  if array_length(v_matches, 1) = 1 then
    if not p_replace then
      return jsonb_build_object('status', 'needs_review', 'reason', 'duplicate_team',
        'team_id', v_matches[1],
        'detail', '已有隊伍「' || (select name from teams where id = v_matches[1])
          || '」（隊名或隊長 email 相同），這筆可能是同一隊重新送出。'
          || '按「以新名單取代」會用這份名單取代原本的名單；也可以忽略。');
    end if;
    v_team := v_matches[1];
    select confirmed_at is not null into v_confirmed from teams where id = v_team;
  elsif p_replace then
    -- The team it duplicated is gone (deleted or renamed since): nothing to
    -- replace, so it becomes an ordinary new team below.
    v_team := null;
  end if;

  -- Emails already registered anywhere but on the team being replaced.
  select string_agg(
           r.email || '（' || r.name || '）在'
             || coalesce('「' || t.name || '」', '沒有隊伍的報名'),
           '、' order by r.email)
    into v_conflicts
  from registrations r
  left join team_members tm on tm.registration_id = r.id
  left join teams t on t.id = tm.team_id
  where r.tournament_id = v_tournament
    and r.email = any(v_emails)
    and (v_team is null or tm.team_id is distinct from v_team);
  if v_conflicts is not null then
    return jsonb_build_object('status', 'needs_review', 'reason', 'email_in_other_team',
      'detail', '已經報名過：' || v_conflicts || '。要先把他們從原本的隊伍移除，再請隊長重新送出。');
  end if;

  if v_team is not null then
    -- Waivers that are about to lose their registration, for the report.
    select count(*) into v_unmatched
    from waivers w
    join team_members tm on tm.registration_id = w.registration_id and tm.team_id = v_team
    join registrations r on r.id = w.registration_id
    where r.email is null or r.email <> all(v_emails);
  end if;

  if p_dry_run then
    return jsonb_build_object(
      'status', 'preview',
      'team_id', v_team,
      'team_name', (select name from teams where id = v_team),
      'confirmed', v_confirmed,
      'waivers_unmatched', v_unmatched,
      'kept', coalesce((
        select jsonb_agg(jsonb_build_object('name', m->>'name', 'email', m->>'email', 'oldName', r.name) order by o)
        from jsonb_array_elements(p_team->'members') with ordinality as x(m, o)
        join team_members tm on tm.team_id = v_team
        join registrations r on r.id = tm.registration_id and r.email = m->>'email'
      ), '[]'::jsonb),
      'added', coalesce((
        select jsonb_agg(jsonb_build_object('name', m->>'name', 'email', m->>'email') order by o)
        from jsonb_array_elements(p_team->'members') with ordinality as x(m, o)
        where v_team is null or not exists (
          select 1 from team_members tm join registrations r on r.id = tm.registration_id
          where tm.team_id = v_team and r.email = m->>'email')
      ), '[]'::jsonb),
      'removed', coalesce((
        select jsonb_agg(jsonb_build_object('name', r.name, 'email', coalesce(r.email, '')) order by r.name)
        from team_members tm join registrations r on r.id = tm.registration_id
        where tm.team_id = v_team and (r.email is null or r.email <> all(v_emails))
      ), '[]'::jsonb));
  end if;

  if v_team is null then
    insert into teams (tournament_id, name, submission_id)
    values (v_tournament, v_name, p_submission_id)
    returning id into v_team;
  else
    with gone as (
      delete from registrations r
      using team_members tm
      where tm.registration_id = r.id and tm.team_id = v_team
        and (r.email is null or r.email <> all(v_emails))
      returning r.id
    )
    select count(*) into v_removed from gone;
  end if;

  for v_member in select * from jsonb_array_elements(p_team->'members') loop
    v_reg := null;
    if v_matches is not null then
      update registrations r
         set name = v_member->>'name',
             gender = (v_member->>'gender')::gender_type,
             is_taiwanese = (v_member->>'is_taiwanese')::boolean,
             phone = coalesce(v_member->>'phone', r.phone),
             submission_id = p_submission_id
        from team_members tm
       where tm.registration_id = r.id and tm.team_id = v_team
         and r.email = v_member->>'email'
      returning r.id into v_reg;
      if v_reg is not null then v_kept := v_kept + 1; end if;
    end if;

    if v_reg is null then
      insert into registrations (tournament_id, submission_id, name, email, phone,
                                 gender, is_taiwanese, is_active)
      values (v_tournament, p_submission_id, v_member->>'name', v_member->>'email',
              v_member->>'phone', (v_member->>'gender')::gender_type,
              (v_member->>'is_taiwanese')::boolean, v_confirmed)
      returning id into v_reg;
      insert into team_members (team_id, registration_id) values (v_team, v_reg);
      v_added := v_added + 1;

      -- Waivers signed before the team registered (D10).
      with linked as (
        update waivers
           set registration_id = v_reg, match_method = 'auto_email', matched_at = now()
         where tournament_id = v_tournament and email = v_member->>'email'
           and registration_id is null and archived_at is null
        returning id
      )
      select count(*) into v_n from linked;
      v_linked := v_linked + v_n;
    end if;

    if (v_member->>'is_captain')::boolean then
      v_captain := v_reg;
    end if;
  end loop;

  update teams
     set name = v_name, captain_registration_id = v_captain, submission_id = p_submission_id
   where id = v_team;

  if v_matches is null then
    return jsonb_build_object('status', 'applied', 'created', true, 'team_id', v_team,
      'members', v_added, 'waivers_linked', v_linked);
  end if;
  return jsonb_build_object('status', 'applied', 'replaced', true, 'team_id', v_team,
    'kept', v_kept, 'added', v_added, 'removed', v_removed,
    'waivers_linked', v_linked, 'waivers_unmatched', v_unmatched, 'confirmed', v_confirmed);
end;
$$;
revoke execute on function apply_team_submission(uuid, jsonb, boolean, boolean) from public, anon, authenticated;

-- ============================================================================
-- RPCs: team review (D7) — team_review_snapshot, edit_team, set_team_seeds
-- ============================================================================
--
-- Team mode's roster is edited by admins only: confirm / unconfirm payment,
-- add / remove members, rename, change captain, withdraw the whole team.
-- The rules (size bounds, foreign quota, "not while scheduled", captain
-- can't be removed) are decided in the app (lib/teamReview, tested there)
-- from team_review_snapshot(). edit_team() takes that same snapshot back as
-- p_expect, locks the tournament row, recomputes it, and writes only if
-- nothing moved: two phones adding the last seat, or one confirming while
-- the other removes a player, get 'stale' (409) instead of a roster past its
-- bounds. Nothing about the rules lives here except what needs the lock
-- itself: an email already registered elsewhere, and a duplicate team name.

create function team_review_snapshot(p_team uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'team_id', t.id,
    'name', t.name,
    'captain', t.captain_registration_id,
    'confirmed', t.confirmed_at is not null,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'is_taiwanese', r.is_taiwanese) order by r.id)
      from team_members tm join registrations r on r.id = tm.registration_id
      where tm.team_id = t.id), '[]'::jsonb),
    'confirmed_foreign_elsewhere', (
      select count(*)
      from teams o
      join team_members tm on tm.team_id = o.id
      join registrations r on r.id = tm.registration_id
      where o.tournament_id = t.tournament_id and o.id <> t.id
        and o.confirmed_at is not null and not r.is_taiwanese),
    'min', tr.min_team_size,
    'max', tr.max_team_size,
    'scope', tr.non_taiwanese_scope,
    'max_foreign', tr.max_non_taiwanese,
    -- A canceled match no longer needs the team: canceling its matches is
    -- how an admin takes a scheduled team out.
    'scheduled', exists (
      select 1 from matches m
      where m.status <> 'canceled'
        and t.id in (m.team_a_id, m.team_b_id, m.referee_team_id)))
  from teams t join tournaments tr on tr.id = t.tournament_id
  where t.id = p_team
$$;
revoke execute on function team_review_snapshot(uuid) from public, anon, authenticated;

-- p_action / p_args:
--   confirm                         team + every member active; appended to
--                                   the seed order
--   unconfirm                       back to unconfirmed, members inactive
--   add_member {name, email (lower-cased), phone, gender, is_taiwanese}
--                                   active at once on a confirmed team (as
--                                   when replacing a roster); unmatched
--                                   waivers with that email attach
--   remove_member {registration_id} registration deleted; its waivers go
--                                   back to unmatched (waivers_clear_match)
--   rename {name}                   refused if another team has the same
--                                   name ignoring case and whitespace — the
--                                   team form's duplicate check relies on it
--   set_captain {registration_id}
--   withdraw                        every member's registration and the team
--                                   deleted (waivers unmatched, not deleted)
--
-- Returns {"status": "ok" | "stale" | "refused", "message", "waivers_linked"}.
create function edit_team(
  p_team uuid,
  p_action text,
  p_args jsonb,
  p_admin uuid,
  p_expect jsonb
) returns jsonb
language plpgsql as $$
declare
  v_tournament uuid;
  v_snap jsonb;
  v_confirmed boolean;
  v_reg uuid;
  v_where text;
  v_linked int := 0;
begin
  select tournament_id into v_tournament from teams where id = p_team;
  if v_tournament is null then
    return jsonb_build_object('status', 'stale');
  end if;
  perform 1 from tournaments where id = v_tournament for update;

  v_snap := team_review_snapshot(p_team);
  if v_snap is distinct from p_expect then
    return jsonb_build_object('status', 'stale');
  end if;
  v_confirmed := (v_snap->>'confirmed')::boolean;

  case p_action
  when 'confirm' then
    update teams
       set confirmed_at = now(), confirmed_by = p_admin,
           seed = coalesce((select max(seed) from teams
                            where tournament_id = v_tournament and confirmed_at is not null), 0) + 1
     where id = p_team;
    update registrations set is_active = true
     where id in (select registration_id from team_members where team_id = p_team);

  when 'unconfirm' then
    update teams set confirmed_at = null, confirmed_by = null, seed = null where id = p_team;
    update registrations set is_active = false
     where id in (select registration_id from team_members where team_id = p_team);

  when 'add_member' then
    select r.email || '（' || r.name || '）已經在'
             || coalesce('「' || t.name || '」', '沒有隊伍的報名') || '裡'
      into v_where
    from registrations r
    left join team_members tm on tm.registration_id = r.id
    left join teams t on t.id = tm.team_id
    where r.tournament_id = v_tournament and r.email = p_args->>'email'
    limit 1;
    if v_where is not null then
      return jsonb_build_object('status', 'refused',
        'message', v_where || '，要先從原本的隊伍移除');
    end if;
    insert into registrations (tournament_id, name, email, phone, gender, is_taiwanese, is_active)
    values (v_tournament, btrim(p_args->>'name'), p_args->>'email', nullif(btrim(p_args->>'phone'), ''),
            (p_args->>'gender')::gender_type, (p_args->>'is_taiwanese')::boolean, v_confirmed)
    returning id into v_reg;
    insert into team_members (team_id, registration_id) values (p_team, v_reg);
    with linked as (
      update waivers
         set registration_id = v_reg, match_method = 'auto_email', matched_at = now()
       where tournament_id = v_tournament and email = p_args->>'email'
         and registration_id is null and archived_at is null
      returning id
    )
    select count(*) into v_linked from linked;

  when 'remove_member' then
    delete from registrations
     where id = (p_args->>'registration_id')::uuid
       and id in (select registration_id from team_members where team_id = p_team);

  when 'rename' then
    if exists (
      select 1 from teams
      where tournament_id = v_tournament and id <> p_team
        and lower(regexp_replace(name, '\s', '', 'g'))
            = lower(regexp_replace(p_args->>'name', '\s', '', 'g'))) then
      return jsonb_build_object('status', 'refused',
        'message', '已經有同名的隊伍（不分大小寫和空白），請換一個隊名');
    end if;
    update teams set name = btrim(p_args->>'name') where id = p_team;

  when 'set_captain' then
    update teams set captain_registration_id = (p_args->>'registration_id')::uuid where id = p_team;

  when 'withdraw' then
    delete from registrations
     where id in (select registration_id from team_members where team_id = p_team);
    delete from teams where id = p_team;

  else
    raise exception 'unknown action %', p_action;
  end case;

  return jsonb_build_object('status', 'ok', 'waivers_linked', v_linked);
end;
$$;
revoke execute on function edit_team(uuid, text, jsonb, uuid, jsonb) from public, anon, authenticated;

-- The seed order the schedule snake-drafts confirmed teams by (team mode has
-- no skill ratings; the admin orders teams or draws lots). p_ids must be
-- exactly the confirmed teams, or another phone confirmed / unconfirmed one
-- in between → 'stale'.
create function set_team_seeds(p_tournament uuid, p_ids uuid[]) returns jsonb
language plpgsql as $$
begin
  perform 1 from tournaments where id = p_tournament for update;
  if (select array_agg(id order by id) from teams
      where tournament_id = p_tournament and confirmed_at is not null)
     is distinct from (select array_agg(x order by x) from unnest(p_ids) x) then
    return jsonb_build_object('status', 'stale');
  end if;
  update teams t set seed = o.ord
    from unnest(p_ids) with ordinality as o(id, ord)
   where t.id = o.id;
  return jsonb_build_object('status', 'ok');
end;
$$;
revoke execute on function set_team_seeds(uuid, uuid[]) from public, anon, authenticated;

-- D24 step 6: record the organizer's order for one tie. Replaces any entry
-- for the same set of teams (the order can be changed), keeps the others.
-- Under the tournament row lock, so two phones deciding two different ties
-- at once don't drop each other's entry. The route checks the set is a
-- current tie before calling.
create function set_tie_order(p_tournament uuid, p_ids uuid[]) returns jsonb
language plpgsql as $$
declare
  v_orders jsonb;
begin
  select tie_orders into v_orders from tournaments where id = p_tournament for update;
  if not found then
    return jsonb_build_object('status', 'no_tournament');
  end if;
  select coalesce(jsonb_agg(e), '[]'::jsonb) into v_orders
    from jsonb_array_elements(v_orders) e
   where (select array_agg(x order by x) from jsonb_array_elements_text(e) x)
         is distinct from (select array_agg(x::text order by x::text) from unnest(p_ids) x);
  update tournaments
     set tie_orders = v_orders || jsonb_build_array(to_jsonb(p_ids::text[]))
   where id = p_tournament;
  return jsonb_build_object('status', 'ok');
end;
$$;
revoke execute on function set_tie_order(uuid, uuid[]) from public, anon, authenticated;

-- ============================================================================
-- RPC: bump_match_score
-- ============================================================================
--
-- The scoring hot path. SELECT-then-UPDATE in the route loses updates when
-- two phones score the same match at once (both read 10, both write 11).
-- Here the increment happens against the committed row under Postgres's row
-- lock, and the rally-point serve flip lands in the same transaction.
-- Do not move this arithmetic back into the app.

create function bump_match_score(
  p_match_id uuid,
  p_set_no int,
  p_side text,
  p_delta int
) returns jsonb
language plpgsql as $$
declare
  updated_set match_sets;
  serving_team uuid;
  match_status_val match_status;
begin
  if p_side not in ('a', 'b') then
    raise exception 'invalid side %', p_side;
  end if;

  -- Finished matches take corrections only through the absolute-set path
  -- (or by reopening the match), not through rally bumps.
  select status into match_status_val from matches where id = p_match_id;
  if match_status_val = 'finished' then
    raise exception 'match_finished' using errcode = 'check_violation';
  end if;

  insert into match_sets (match_id, set_no, score_a, score_b)
  values (
    p_match_id, p_set_no,
    case when p_side = 'a' then greatest(0, p_delta) else 0 end,
    case when p_side = 'b' then greatest(0, p_delta) else 0 end
  )
  on conflict (match_id, set_no) do update set
    score_a = case
      when p_side = 'a' then greatest(0, match_sets.score_a + p_delta)
      else match_sets.score_a
    end,
    score_b = case
      when p_side = 'b' then greatest(0, match_sets.score_b + p_delta)
      else match_sets.score_b
    end,
    updated_at = now()
  returning * into updated_set;

  -- Serve goes to whoever just scored; a negative delta is a correction and
  -- leaves the serve alone.
  if p_delta > 0 then
    select case when p_side = 'a' then team_a_id else team_b_id end
    into serving_team
    from matches where id = p_match_id;
    if serving_team is not null then
      update matches set serving_team_id = serving_team where id = p_match_id;
    end if;
  end if;

  return to_jsonb(updated_set);
end;
$$;

-- ============================================================================
-- RPC: import_tournament_payload (D22)
-- ============================================================================
--
-- Restores an export of the SAME format_version, atomically: one bad row
-- rolls back everything instead of leaving a half-imported database. The
-- route snapshots the current state into import_backups before calling this.
--
-- Older backups are refused rather than coerced. Reading them is the archive
-- viewer's job (D5); this is the match-day "put it back how it was" lever,
-- and silently filling gaps with defaults is the wrong behaviour for that.
--
-- Bump IMPORT_FORMAT_VERSION together with the export's format_version
-- whenever the payload shape changes, in the same migration that changes it.
--
-- Admins aren't in the payload (PIN hashes). The admin FKs are DEFERRABLE so
-- rows can land first; any reference to an admin this database doesn't have
-- is nulled before commit. On the same deployment that's a no-op; restoring
-- into a fresh deployment just loses "who confirmed this".

create function import_tournament_payload(payload jsonb)
returns jsonb
language plpgsql as $$
declare
  import_format_version constant int := 2;
  tid uuid;
begin
  if coalesce((payload->>'format_version')::int, 1) <> import_format_version then
    raise exception 'unsupported format_version % (this database imports %)',
      coalesce(payload->>'format_version', '1 (none)'), import_format_version
      using errcode = 'invalid_parameter_value';
  end if;

  tid := (payload->'tournament'->>'id')::uuid;
  if tid is null then
    raise exception 'payload missing tournament.id';
  end if;

  set constraints all deferred;

  -- Supabase's pg_safeupdate rejects a DELETE without a WHERE clause, and
  -- folds away provably-true ones (`where true`). A semi-join on the same
  -- table survives planning while matching every row. Cascades take every
  -- tournament-owned table with it.
  delete from tournaments where id in (select id from tournaments);

  -- theme_color (D25) came after the first format-2 backups; those restore
  -- with the default instead of failing on NOT NULL.
  insert into tournaments
    select * from jsonb_populate_record(null::tournaments,
      jsonb_build_object('theme_color', 'orange') || (payload->'tournament'));
  insert into tournament_logos
    select * from jsonb_populate_recordset(null::tournament_logos,
      coalesce(payload->'tournament_logos', '[]'::jsonb));

  -- FK order: submissions before the rows that cite them; registrations
  -- before teams (captain) and waivers; teams before members and matches.
  insert into form_submissions
    select * from jsonb_populate_recordset(null::form_submissions,
      coalesce(payload->'form_submissions', '[]'::jsonb));
  insert into registrations
    select * from jsonb_populate_recordset(null::registrations,
      coalesce(payload->'registrations', '[]'::jsonb));
  insert into teams
    select * from jsonb_populate_recordset(null::teams,
      coalesce(payload->'teams', '[]'::jsonb));
  insert into team_members
    select * from jsonb_populate_recordset(null::team_members,
      coalesce(payload->'team_members', '[]'::jsonb));
  insert into waivers
    select * from jsonb_populate_recordset(null::waivers,
      coalesce(payload->'waivers', '[]'::jsonb));
  insert into matches
    select * from jsonb_populate_recordset(null::matches,
      coalesce(payload->'matches', '[]'::jsonb));
  insert into match_sets
    select * from jsonb_populate_recordset(null::match_sets,
      coalesce(payload->'match_sets', '[]'::jsonb));
  insert into announcements
    select * from jsonb_populate_recordset(null::announcements,
      coalesce(payload->'announcements', '[]'::jsonb));

  -- Drop references to admins that don't exist here (see header).
  update form_submissions set resolved_by = null
    where resolved_by is not null and resolved_by not in (select id from admins);
  update registrations set confirmed_by = null
    where confirmed_by is not null and confirmed_by not in (select id from admins);
  update teams set confirmed_by = null
    where confirmed_by is not null and confirmed_by not in (select id from admins);
  update waivers set matched_by = null
    where matched_by is not null and matched_by not in (select id from admins);
  update waivers set archived_by = null
    where archived_by is not null and archived_by not in (select id from admins);

  set constraints all immediate;

  return jsonb_build_object(
    'tournament_id', tid,
    'counts', jsonb_build_object(
      'form_submissions', jsonb_array_length(coalesce(payload->'form_submissions', '[]'::jsonb)),
      'registrations',    jsonb_array_length(coalesce(payload->'registrations', '[]'::jsonb)),
      'teams',            jsonb_array_length(coalesce(payload->'teams', '[]'::jsonb)),
      'team_members',     jsonb_array_length(coalesce(payload->'team_members', '[]'::jsonb)),
      'waivers',          jsonb_array_length(coalesce(payload->'waivers', '[]'::jsonb)),
      'matches',          jsonb_array_length(coalesce(payload->'matches', '[]'::jsonb)),
      'match_sets',       jsonb_array_length(coalesce(payload->'match_sets', '[]'::jsonb)),
      'announcements',    jsonb_array_length(coalesce(payload->'announcements', '[]'::jsonb)),
      'tournament_logos', jsonb_array_length(coalesce(payload->'tournament_logos', '[]'::jsonb))
    )
  );
end;
$$;

-- ============================================================================

insert into schema_migrations (version, name) values ('0001', 'init');
