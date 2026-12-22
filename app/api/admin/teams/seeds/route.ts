import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUnlockedAdmin } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getCurrentTournament } from "@/lib/db/repository";
import { shuffled } from "@/lib/teamReview";

/**
 * Team mode's seed order (2026-12 decision): the schedule snake-drafts the
 * confirmed teams into groups in this order, and team mode has no skill
 * ratings to derive it from. The admin orders teams by hand (`order`), or
 * draws lots (`draw`: shuffled here, on the server, so it isn't the phone
 * that decides).
 *
 * `ids` is the confirmed teams as the admin's screen listed them — in the new
 * order for `order`. If the confirmed set has changed since, 409.
 * Reversible (reorder again), so no PIN. Only takes effect when the schedule
 * is next generated.
 */

const Body = z.object({
  action: z.enum(["order", "draw"]),
  ids: z.array(z.string().uuid()).max(64),
});

export async function POST(req: Request) {
  try {
    await requireUnlockedAdmin();
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
  try {
    const { action, ids } = Body.parse(await req.json());
    const tournament = await getCurrentTournament();
    if (!tournament || tournament.registration_mode !== "team") {
      return NextResponse.json(
        { error: "individual_mode", message: "種子順序只用在隊伍報名的賽事" },
        { status: 409 },
      );
    }
    if (new Set(ids).size !== ids.length) {
      return NextResponse.json({ error: "隊伍重複" }, { status: 400 });
    }
    const order = action === "draw" ? shuffled(ids) : ids;
    const { data, error } = await supabaseAdmin().rpc("set_team_seeds", {
      p_tournament: tournament.id,
      p_ids: order,
    });
    if (error) throw error;
    if ((data as { status: string }).status !== "ok") {
      return NextResponse.json(
        { error: "已確認的隊伍有變動（可能是另一支手機剛操作過），請重新整理後再試" },
        { status: 409 },
      );
    }
    return NextResponse.json({ ok: true, order });
  } catch (e) {
    console.error("team seeds failed", e);
    const message =
      e instanceof Error
        ? e.message
        : typeof e === "object" && e && "message" in e
          ? String((e as { message: unknown }).message)
          : "error";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
