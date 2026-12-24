-- 0006: two RPC changes, both compatible with the code running before them.
--
-- 1. import_tournament_payload()
--    * Older format-2 backups (taken before tie_orders existed) restore with
--      the column's default instead of failing on NOT NULL.
--    * score_edits (the scoring audit) survive an import. They hang off
--      matches with ON DELETE CASCADE, and neither the backup nor the
--      pre-import snapshot carries them, so restoring on match day used to
--      wipe the very history that explains what went wrong. They're set
--      aside before the wipe and put back for every match the restored data
--      still has; rows for matches the backup doesn't have are dropped
--      without failing the import.
--
-- 2. start_new_season()
--    One deployment is shared by cups taking turns (北加 in May, 南加 in
--    November), so a new season is nearly always a different cup: it takes
--    the new name and year from the organizer instead of always adding one
--    year (北加 2027 → 南加 2027 is the same year). The new parameters have
--    defaults, so the code deployed before this (which doesn't send them)
--    still finds the function by named arguments and gets the old
--    behaviour: next year, same name.
--
-- Function bodies are copied from 0001 with only the described changes.

-- ============================================================================
-- import_tournament_payload
-- ============================================================================

create or replace function import_tournament_payload(payload jsonb)
returns jsonb
language plpgsql as $$
declare
  import_format_version constant int := 2;
  tid uuid;
  kept_edits jsonb;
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

  -- The scoring audit isn't in any backup; keep this database's copy.
  select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) into kept_edits from score_edits s;

  -- Supabase's pg_safeupdate rejects a DELETE without a WHERE clause, and
  -- folds away provably-true ones (`where true`). A semi-join on the same
  -- table survives planning while matching every row. Cascades take every
  -- tournament-owned table with it.
  delete from tournaments where id in (select id from tournaments);

  -- jsonb_populate_record does NOT apply column defaults: a key missing from
  -- the JSON becomes null. Every NOT NULL column with a default that was
  -- added after the first format-2 backups needs its default here, or those
  -- backups fail to restore. theme_color (D25) and tie_orders (D24) so far;
  -- add the next one in the migration that adds the column.
  insert into tournaments
    select * from jsonb_populate_record(null::tournaments,
      jsonb_build_object('theme_color', 'orange', 'tie_orders', '[]'::jsonb)
        || (payload->'tournament'));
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

  -- Back with the matches that still exist; the rest belonged to matches
  -- this backup doesn't have.
  insert into score_edits
    select e.* from jsonb_populate_recordset(null::score_edits, kept_edits) e
    where e.match_id in (select id from matches);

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
  update score_edits set admin_id = null
    where admin_id is not null and admin_id not in (select id from admins);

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
-- create or replace keeps the grants, but say it again (0002 did the first).
revoke execute on function import_tournament_payload(jsonb) from public, anon, authenticated;

-- ============================================================================
-- start_new_season
-- ============================================================================
--
-- Adding parameters makes a NEW overload, so the old signature is dropped
-- first: two candidates would make the named-argument call ambiguous.
--
-- New parameters, all optional:
--   p_new_name / p_new_year: the new cup's name and year. Null = old
--     behaviour (same name, year + 1). The year may stay the same, never go
--     back; the name can't be blank.
--   p_expected_name: the name the admin saw, checked with p_expected_year.
--     A new season must change the name or the year ('unchanged'
--     otherwise), so after one call the pair no longer matches and a double
--     submit or a second admin gets 'stale', as before. With same-year cup
--     switches the year alone no longer proves that.
--
-- Returns {"status": "ok" | "stale" | "actor_disabled" | "no_tournament" |
--          "bad_year" | "blank_name" | "unchanged", "year", "name",
--          "deleted": {table: rows}}.

drop function start_new_season(
  uuid, int, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean
);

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
  p_disable_other_admins boolean,
  p_new_name text default null,
  p_new_year int default null,
  p_expected_name text default null
) returns jsonb
language plpgsql as $$
declare
  tid uuid;
  cur_year int;
  cur_name text;
  new_year int;
  new_name text;
  n int;
  deleted jsonb := '{}'::jsonb;
begin
  -- Same lock mode as disable_admin, so the two serialise.
  lock table admins in share row exclusive mode;
  if not exists (select 1 from admins where id = p_actor and disabled_at is null) then
    return jsonb_build_object('status', 'actor_disabled');
  end if;

  select id, year, name into tid, cur_year, cur_name from tournaments for update;
  if tid is null then
    return jsonb_build_object('status', 'no_tournament');
  end if;
  if cur_year <> p_expected_year
     or (p_expected_name is not null and cur_name <> p_expected_name) then
    return jsonb_build_object('status', 'stale', 'year', cur_year, 'name', cur_name);
  end if;

  new_year := coalesce(p_new_year, cur_year + 1);
  new_name := coalesce(btrim(p_new_name), cur_name);
  if new_year < cur_year then
    return jsonb_build_object('status', 'bad_year', 'year', cur_year);
  end if;
  if new_name = '' then
    return jsonb_build_object('status', 'blank_name');
  end if;
  if new_year = cur_year and new_name = cur_name then
    return jsonb_build_object('status', 'unchanged');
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
    name = new_name,
    year = new_year,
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

  return jsonb_build_object(
    'status', 'ok', 'year', new_year, 'name', new_name, 'deleted', deleted
  );
end;
$$;
revoke execute on function start_new_season(
  uuid, int, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean,
  text, int, text
) from public, anon, authenticated;
