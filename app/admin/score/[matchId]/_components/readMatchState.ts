import { supabaseBrowser } from "@/lib/supabase/client";
import type { MatchSet, MatchStatus } from "@/lib/db/types";

export interface MatchState {
  status: MatchStatus;
  servingTeamId: string | null;
  winnerTeamId: string | null;
  startedAt: string | null;
  sets: MatchSet[];
}

/**
 * The match as stored now, read with the anon key (matches and match_sets
 * are public). Used after a failed write — a timed-out or lost response may
 * still have been written, so the screen shows what's stored instead of
 * guessing — and every few seconds, so a second phone on the same match sees
 * the other's points and status. Throws on any failure.
 */
export async function readMatchState(matchId: string): Promise<MatchState> {
  const db = supabaseBrowser();
  const [m, s] = await Promise.all([
    db
      .from("matches")
      .select("status, serving_team_id, winner_team_id, started_at")
      .eq("id", matchId)
      .abortSignal(AbortSignal.timeout(10_000))
      .single(),
    db
      .from("match_sets")
      .select("*")
      .eq("match_id", matchId)
      .order("set_no", { ascending: true })
      .abortSignal(AbortSignal.timeout(10_000)),
  ]);
  if (m.error) throw m.error;
  if (s.error) throw s.error;
  return {
    status: m.data.status as MatchStatus,
    servingTeamId: m.data.serving_team_id,
    winnerTeamId: m.data.winner_team_id,
    startedAt: m.data.started_at,
    sets: (s.data ?? []) as MatchSet[],
  };
}
