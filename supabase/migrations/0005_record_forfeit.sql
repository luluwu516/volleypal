-- record_forfeit(): a team that doesn't show up forfeits, in one step.
--
-- The scoring screen's 「棄權」 button. The other side wins 25:0, 25:0, so
-- the standings count it as an ordinary 2:0 (D24). Before this the only way
-- was finishing the match with no score (0:0 in sets, so the forfeit cost
-- the absent team nothing in set or point ratio) or tapping +1 fifty times.
--
-- One transaction, the match row locked first (like bump_match_score() since
-- 0004), so a point and a forfeit landing together are serialized: whichever
-- locks second sees the other's result and refuses (has_points, or
-- match_finished in the bump). The conditions match lib/forfeit.ts:
--   * status pending or live (not finished, not canceled)
--   * both teams known
--   * no points in any set (0:0 rows, e.g. a +1 taken back, are fine and
--     are replaced)
-- The audit row in score_edits is written in the same transaction, so the
-- scoring history always shows a forfeit for what it is.
--
-- New function only, nothing the running app calls changes (D3): safe to
-- apply before or after the code that uses it; the button fails until it
-- exists, so apply it first.

create function record_forfeit(
  p_match_id uuid,
  p_forfeit_side text,
  p_admin_id uuid
) returns jsonb
language plpgsql as $$
declare
  m matches;
  v_winner uuid;
  v_before jsonb;
begin
  if p_forfeit_side not in ('a', 'b') then
    raise exception 'invalid side %', p_forfeit_side;
  end if;

  select * into m from matches where id = p_match_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if m.status not in ('pending', 'live') then
    return jsonb_build_object('status', 'not_open');
  end if;
  if m.team_a_id is null or m.team_b_id is null then
    return jsonb_build_object('status', 'teams_unknown');
  end if;
  if exists (
    select 1 from match_sets
     where match_id = p_match_id and (score_a > 0 or score_b > 0)
  ) then
    return jsonb_build_object('status', 'has_points');
  end if;

  select coalesce(jsonb_agg(to_jsonb(s) order by s.set_no), '[]'::jsonb)
    into v_before
    from match_sets s where s.match_id = p_match_id;
  delete from match_sets where match_id = p_match_id;

  insert into match_sets (match_id, set_no, score_a, score_b, finished_at)
  select p_match_id, n,
         case when p_forfeit_side = 'a' then 0 else 25 end,
         case when p_forfeit_side = 'a' then 25 else 0 end,
         now()
    from generate_series(1, 2) n;

  v_winner := case when p_forfeit_side = 'a' then m.team_b_id else m.team_a_id end;
  update matches
     set status = 'finished', winner_team_id = v_winner, serving_team_id = null
   where id = p_match_id;

  insert into score_edits (match_id, admin_id, set_no, before, after)
  values (p_match_id, p_admin_id, null, v_before,
          jsonb_build_object('action', 'forfeit', 'forfeit_side', p_forfeit_side,
                             'winner_team_id', v_winner));

  return jsonb_build_object('status', 'ok', 'winner_team_id', v_winner);
end;
$$;

revoke execute on function record_forfeit(uuid, text, uuid)
  from public, anon, authenticated;
