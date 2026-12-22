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
  -- Team mode: unused — the cap is num_teams.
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
  -- reconcile button explains what's missing instead of failing.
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
  venue_drink_options, dinner_venue_name, dinner_venue_address, created_at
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
-- settings); venue info and links are blanked only if asked.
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
  uuid, int, boolean, boolean, boolean, boolean, boolean, boolean, boolean
) from public, anon, authenticated;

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

  insert into tournaments
    select * from jsonb_populate_record(null::tournaments, payload->'tournament');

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
      'announcements',    jsonb_array_length(coalesce(payload->'announcements', '[]'::jsonb))
    )
  );
end;
$$;

-- ============================================================================

insert into schema_migrations (version, name) values ('0001', 'init');
