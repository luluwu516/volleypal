-- bump_match_score(): lock the match row while reading its status.
--
-- 0001 read the status with a plain SELECT. When one phone finishes a match
-- while another adds a point, the bump could read the old 'live' (the
-- finish not committed yet) and write the point anyway: the match ended up
-- finished with a score the organizer never saw, which feeds the set and
-- point ratios of the standings. `for update` makes the bump wait for the
-- finish to commit, then read 'finished' and refuse.
--
-- Concurrent bumps on one match already queued on this row (the serve
-- update below), so this adds no new waiting between scorers.
--
-- Only the status read changes. The comment on finished matches no longer
-- mentions the absolute-set path: the score route doesn't offer one any
-- more, so a finished match is reopened before its score is changed.
--
-- Compatible with the running app in either order (D3): same signature,
-- same results, same errors.

create or replace function bump_match_score(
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

  -- A finished match must be reopened (set back to live) before its score
  -- can change. Locked so a finish committing right now is seen.
  select status into match_status_val from matches where id = p_match_id for update;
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

revoke execute on function bump_match_score(uuid, int, text, int)
  from public, anon, authenticated;
