import { NextResponse } from "next/server";
import { z } from "zod";
import { unlockedAdminOr, errorText, jsonError } from "@/lib/auth/guard";
import { supabaseAdmin } from "@/lib/supabase/server";

const Body = z.object({
  side: z.enum(["a", "b"]),
  teamId: z.string().uuid().nullable(),
});

/**
 * Assign (or clear) one side of a knockout match by hand — e.g. a semi was
 * canceled after a withdrawal and the remaining team goes to the final.
 *
 * Like the referee route, the choice sticks by dropping the slot's source:
 * team_x_from is set to null, so autoFill never fills it and planUnfills()
 * never clears it. Clearing leaves the slot with no team and no source
 * (shown as 待定).
 *
 * Only before the match starts (pending), checked again in the write. The
 * team must be in the tournament (team mode: confirmed) and not the other
 * side. Playing elsewhere in the same slot is only flagged in the picker.
 * No PIN: picking again undoes it.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const guard = await unlockedAdminOr();
    if ("response" in guard) return guard.response;
    const { id } = await params;
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return jsonError("invalid body", 400);
    const { side, teamId } = parsed.data;
    const db = supabaseAdmin();

    const { data: match, error: mErr } = await db
      .from("matches")
      .select("id, tournament_id, stage, status, team_a_id, team_b_id")
      .eq("id", id)
      .maybeSingle();
    if (mErr) throw mErr;
    if (!match) return jsonError("找不到這場比賽", 404);
    if (match.stage !== "knockout") return jsonError("只有淘汰賽可以指派隊伍", 400);
    if (match.status !== "pending") return jsonError("只能指派還沒開打的比賽", 409);

    if (teamId !== null) {
      const other = side === "a" ? match.team_b_id : match.team_a_id;
      if (teamId === other) return jsonError("兩邊不能是同一隊", 400);
      const [{ data: team, error: tErr }, { data: t, error: tourErr }] = await Promise.all([
        db.from("teams").select("id, tournament_id, confirmed_at").eq("id", teamId).maybeSingle(),
        db.from("tournaments").select("registration_mode").eq("id", match.tournament_id).maybeSingle(),
      ]);
      if (tErr) throw tErr;
      if (tourErr) throw tourErr;
      if (!team || team.tournament_id !== match.tournament_id) {
        return jsonError("這支隊伍不在這個賽事裡", 400);
      }
      if (t?.registration_mode === "team" && !team.confirmed_at) {
        return jsonError("這支隊伍還沒確認付款", 400);
      }
    }

    const col = side === "a" ? "team_a_id" : "team_b_id";
    const fromCol = side === "a" ? "team_a_from" : "team_b_from";
    const { data: updated, error } = await db
      .from("matches")
      .update({ [col]: teamId, [fromCol]: null })
      .eq("id", id)
      .eq("status", "pending")
      .select("id");
    if (error) throw error;
    if (!updated?.length) return jsonError("這場比賽剛開打，不能再改隊伍", 409);

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("assign knockout team failed", e);
    return jsonError(errorText(e), 500);
  }
}
