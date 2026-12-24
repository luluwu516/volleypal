import { NextResponse } from "next/server";
import { supabaseAdmin } from "./supabase/server";

/** Shown by both routes and on /admin/teams once a match has started. */
export const TEAMS_STARTED_MESSAGE =
  "比賽已開打，不能重新分隊。要調整請用未分隊、移動球員";
export const TEAMS_STALE_MESSAGE = "隊伍剛被其他主辦更新，請重新整理頁面後再試";
const ROSTER_CHANGED_MESSAGE = "球員列表剛有變動，請重新整理頁面後再分隊";

export interface NewTeam {
  name: string;
  color: string | null;
  members: string[];
}

/**
 * 一鍵分隊 and 取消分隊 (teams = []): replace every team of the tournament in
 * one transaction (RPC replace_teams, migration 0007). The RPC locks the
 * tournament row and re-checks what the routes checked first — no match
 * started, the team count the organizer's screen showed — so two phones
 * pressing together can't both go through, and a failure halfway leaves the
 * old teams in place. Returns the response to send when it refused, else null.
 */
export async function replaceTeams(
  tournamentId: string,
  expectedTeamCount: number,
  teams: NewTeam[],
): Promise<NextResponse | null> {
  const { data, error } = await supabaseAdmin().rpc("replace_teams", {
    p_tournament_id: tournamentId,
    p_expected_team_count: expectedTeamCount,
    p_teams: teams,
  });
  if (error) throw error;
  const status = (data as { status: string }).status;
  switch (status) {
    case "ok":
      return null;
    case "not_found":
      return NextResponse.json({ error: "tournament not found" }, { status: 404 });
    case "started":
      return NextResponse.json({ error: TEAMS_STARTED_MESSAGE }, { status: 409 });
    case "stale":
      return NextResponse.json({ error: TEAMS_STALE_MESSAGE }, { status: 409 });
    case "roster_changed":
      return NextResponse.json({ error: ROSTER_CHANGED_MESSAGE }, { status: 409 });
    default:
      throw new Error(`replace_teams: unexpected status ${status}`);
  }
}
