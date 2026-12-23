-- Team mode: the public may read only confirmed teams.
--
-- 0001 opened teams and team_members to anon once teams_public_at has
-- passed, with no regard for payment. The public /teams page lists only
-- confirmed teams in team mode (an unconfirmed team may never play), but
-- the anon key ships in every page, so anyone could query /rest/v1/teams
-- and see which teams had signed up and not paid yet. Same time gate as
-- before, plus: in team mode, confirmed_at must be set.
--
-- Individual mode never sets teams.confirmed_at (confirmation is per
-- player), so the extra condition applies to team mode only; otherwise
-- every generated team would vanish from the public.
--
-- Compatible with the running app in either order (D3): the app reads teams
-- with the service role, which bypasses RLS.

drop policy "public read teams" on teams;
drop policy "public read team_members" on team_members;

create policy "public read teams" on teams for select using (
  exists (
    select 1 from tournaments t
    where t.id = teams.tournament_id
      and t.teams_public_at is not null
      and t.teams_public_at <= now()
      and (t.registration_mode = 'individual' or teams.confirmed_at is not null)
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
      and (t.registration_mode = 'individual' or tm.confirmed_at is not null)
  )
);
