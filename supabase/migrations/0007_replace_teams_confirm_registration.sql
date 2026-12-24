-- 0007: two new RPCs for individual mode, so the checks and the writes they
-- guard happen in one transaction. New functions only: the code deployed
-- before this doesn't call them, so it keeps working; the new code needs
-- them, so apply this first.
--
-- 1. replace_teams()  一鍵分隊 / 取消分隊
--    The route used to delete every match and team, then insert the new
--    teams one request at a time. Three problems:
--      * it deleted live and finished matches too, scores and the scoring
--        audit (score_edits, by cascade) with them;
--      * a request failing halfway left only some of the teams;
--      * two phones pressing at once could both delete and both insert.
--    Now: lock the tournament row, refuse once any match is live or
--    finished, refuse when the team count isn't the one the organizer's
--    screen showed (the other phone got there first), check the roster is
--    still the active one the teams were built from, then replace
--    everything. Any error rolls the whole thing back.
--
-- 2. confirm_registration()  確認報名 (individual mode)
--    The route counted the active roster and the non-Taiwanese players, then
--    updated in a separate request, so two confirmations landing together
--    (two organizers, or one tapping 確認 down the waitlist) both saw the
--    last free seat and the roster went over its cap. Now the tournament
--    row is locked first, so confirmations queue and each one counts what
--    the previous one wrote. Foreign rule: only the tournament scope blocks
--    confirmation (non-Taiwanese on the active roster + this player must
--    stay within max_non_taiwanese); the team scope is enforced when teams
--    are built, not here; none never blocks. The waiver check stays in the
--    route.

-- ============================================================================
-- replace_teams
-- ============================================================================
--
-- p_teams: [{ "name": text, "color": text | null, "members": [registration id, …] }, …]
--          in seed order. [] removes every team (取消分隊).
-- Returns { status }:
--   ok              done; also { teams } = how many were created
--   not_found       no such tournament
--   started         a match is live or finished: nothing changed
--   stale           the tournament has a different number of teams than
--                   p_expected_team_count: nothing changed
--   roster_changed  the members aren't exactly the active registrations
--                   (someone was confirmed, sent back or deleted meanwhile):
--                   nothing changed

create function replace_teams(
  p_tournament_id uuid,
  p_expected_team_count int,
  p_teams jsonb
) returns jsonb
language plpgsql as $$
declare
  v_team jsonb;
  v_seed int;
  v_team_id uuid;
  v_members uuid[];
  v_active int;
begin
  perform 1 from tournaments where id = p_tournament_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  if exists (
    select 1 from matches
     where tournament_id = p_tournament_id and status in ('live', 'finished')
  ) then
    return jsonb_build_object('status', 'started');
  end if;

  if (select count(*) from teams where tournament_id = p_tournament_id)
     <> p_expected_team_count then
    return jsonb_build_object('status', 'stale');
  end if;

  if jsonb_array_length(p_teams) > 0 then
    select coalesce(array_agg(m::uuid), '{}')
      into v_members
      from jsonb_array_elements(p_teams) t,
           jsonb_array_elements_text(t->'members') m;
    select count(*) into v_active
      from registrations
     where tournament_id = p_tournament_id and is_active;
    -- Every member an active registration of this tournament, each once,
    -- and nobody active left out.
    if cardinality(v_members) <> v_active
       or (select count(distinct x) from unnest(v_members) x) <> v_active
       or exists (
         select 1 from unnest(v_members) x
          where not exists (
            select 1 from registrations r
             where r.id = x and r.tournament_id = p_tournament_id and r.is_active
          )
       ) then
      return jsonb_build_object('status', 'roster_changed');
    end if;
  end if;

  -- Matches first: they point at teams with ON DELETE SET NULL, and a
  -- schedule for teams that no longer exist is meaningless. Only pending /
  -- canceled ones can be left by now.
  delete from matches where tournament_id = p_tournament_id;
  delete from teams where tournament_id = p_tournament_id;

  for v_team, v_seed in
    select value, ordinality from jsonb_array_elements(p_teams) with ordinality
  loop
    insert into teams (tournament_id, name, color, seed)
    values (p_tournament_id, v_team->>'name', v_team->>'color', v_seed)
    returning id into v_team_id;
    insert into team_members (team_id, registration_id)
    select v_team_id, m::uuid
      from jsonb_array_elements_text(v_team->'members') m;
  end loop;

  return jsonb_build_object('status', 'ok', 'teams', jsonb_array_length(p_teams));
end;
$$;

revoke execute on function replace_teams(uuid, int, jsonb) from public, anon, authenticated;

-- ============================================================================
-- confirm_registration
-- ============================================================================
--
-- Returns { status }:
--   ok                 confirmed
--   already_active     nothing to do (a double tap)
--   not_found          no such registration
--   roster_full        { count, max }: the active roster is at its cap
--   non_tw_quota_full  { count, max }: tournament-scope foreign cap reached

create function confirm_registration(
  p_registration_id uuid,
  p_admin_id uuid
) returns jsonb
language plpgsql as $$
declare
  v_tid uuid;
  t tournaments;
  r registrations;
  v_total int;
  v_foreign int;
begin
  select tournament_id into v_tid from registrations where id = p_registration_id;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  -- The lock every confirmation takes, before counting.
  select * into t from tournaments where id = v_tid for update;

  select * into r from registrations where id = p_registration_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if r.is_active then
    return jsonb_build_object('status', 'already_active');
  end if;

  select count(*), count(*) filter (where not is_taiwanese)
    into v_total, v_foreign
    from registrations
   where tournament_id = v_tid and is_active;

  if v_total >= t.max_active_participants then
    return jsonb_build_object('status', 'roster_full',
      'count', v_total, 'max', t.max_active_participants);
  end if;
  if t.non_taiwanese_scope = 'tournament' and not r.is_taiwanese
     and v_foreign >= t.max_non_taiwanese then
    return jsonb_build_object('status', 'non_tw_quota_full',
      'count', v_foreign, 'max', t.max_non_taiwanese);
  end if;

  update registrations
     set is_active = true, confirmed_by = p_admin_id, confirmed_at = now()
   where id = p_registration_id;
  return jsonb_build_object('status', 'ok');
end;
$$;

revoke execute on function confirm_registration(uuid, uuid) from public, anon, authenticated;
