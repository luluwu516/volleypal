import { NextResponse } from "next/server";
import { getCurrentTournament } from "@/lib/db/repository";

/**
 * For routes that only make sense in individual mode — one-click team
 * building, per-player confirmation, moving players between generated
 * teams. In team mode (D6, D7) the teams come from captains' forms: these
 * routes would wipe them (一鍵分隊, 取消分隊) or edit rosters without the
 * size checks team mode needs. Returns the refusal to send, or null.
 *
 * One deployment, one tournament (D1), so the current tournament's mode is
 * the mode.
 */
export async function refuseInTeamMode(): Promise<NextResponse | null> {
  const t = await getCurrentTournament();
  if (t?.registration_mode !== "team") return null;
  return NextResponse.json(
    { error: "team_mode", message: "這個賽事是隊伍報名，隊伍名單由隊伍審核處理" },
    { status: 409 },
  );
}
