import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUnlockedAdmin } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getCurrentTournament, listMatches, listMatchSets } from "@/lib/db/repository";
import { tiesToDecide } from "@/lib/ranking-helpers";
import { sameSet } from "@/lib/ranking";
import { tieOrdersOf } from "@/lib/tieOrders";
import { advanceBracket } from "@/lib/autoFillKnockout";

/**
 * D24 step 6: teams level on every criterion are ordered by the organizer,
 * however they settled it on site (draw, playoff, rock-paper-scissors). The
 * app only records the order.
 *
 * `teamIds` is one current tie (decided or not), best first. A set that
 * isn't a current tie — a score was corrected since the page loaded — is
 * refused with 409. Reversible (save another order), so no PIN.
 *
 * Saving runs autoFill: the knockout slots the tie held fill now. Slots
 * already filled are never overwritten (autoFill only fills empty ones), so
 * changing a decided order afterwards needs the knockout fixed by hand.
 */

const Body = z.object({
  teamIds: z.array(z.string().uuid()).min(2).max(16),
});

export async function POST(req: Request) {
  try {
    await requireUnlockedAdmin();
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
  try {
    const { teamIds } = Body.parse(await req.json());
    if (new Set(teamIds).size !== teamIds.length) {
      return NextResponse.json({ error: "隊伍重複" }, { status: 400 });
    }
    const tournament = await getCurrentTournament();
    if (!tournament) return NextResponse.json({ error: "尚未建立賽事" }, { status: 404 });

    const matches = await listMatches(tournament.id);
    const sets = await listMatchSets(matches.map((m) => m.id));
    const current = tiesToDecide(matches, sets, tieOrdersOf(tournament));
    if (!current.some((t) => sameSet(t.teamIds, teamIds))) {
      return NextResponse.json(
        { error: "這幾隊已經不是同分了（可能有比分剛被修改），請重新整理後再試" },
        { status: 409 },
      );
    }

    const db = supabaseAdmin();
    const { data, error } = await db.rpc("set_tie_order", {
      p_tournament: tournament.id,
      p_ids: teamIds,
    });
    if (error) throw error;
    if ((data as { status: string }).status !== "ok") {
      return NextResponse.json({ error: "尚未建立賽事" }, { status: 404 });
    }
    await advanceBracket(db, tournament.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("tie order failed", e);
    const message =
      e instanceof Error
        ? e.message
        : typeof e === "object" && e && "message" in e
          ? String((e as { message: unknown }).message)
          : "error";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
