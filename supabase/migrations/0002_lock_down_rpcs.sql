-- Close what 0001 left reachable with the public keys.
--
-- 1. Four functions were still executable by PUBLIC (Postgres's default
--    for new functions), so anyone holding the anon key — it ships in every
--    page — could call them over the Data API:
--      bump_match_score, import_tournament_payload, try_rate_limit,
--      purge_stale_rate_limits.
--    None of them is security definer, so RLS has been stopping every write
--    they attempt (checked: anon calling the import or the rate limiter is
--    refused by RLS). That makes RLS the only layer; revoking here means a
--    later, looser policy can't turn them into a public write path. The app
--    only calls them with the service role, whose grant is its own (0001's
--    default privileges), so nothing the app does changes.
--
-- 2. 0001 hid the tournaments columns an anonymous visitor has no use for
--    (the response-sheet IDs and the organizers' tie-break orders) from
--    `anon` only. `authenticated` — anyone who signs up through Supabase
--    Auth, if sign-ups are on — still read every column. Same column grant
--    as anon's. The app never uses the authenticated role.
--
-- Compatible with the running app in either order (D3): it only takes away
-- rights the app doesn't use.

revoke execute on function bump_match_score(uuid, int, text, int)
  from public, anon, authenticated;
revoke execute on function import_tournament_payload(jsonb)
  from public, anon, authenticated;
revoke execute on function try_rate_limit(text, int, int)
  from public, anon, authenticated;
revoke execute on function purge_stale_rate_limits()
  from public, anon, authenticated;

revoke select on tournaments from authenticated;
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
) on tournaments to authenticated;

-- Recorded here too (like 0001), so pasting this file into the SQL editor
-- leaves the same trace; the migrate script fills in the checksum.
insert into schema_migrations (version, name) values ('0002', 'lock_down_rpcs')
  on conflict (version) do nothing;
