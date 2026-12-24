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
 * `expected` is what the screen showed: decided or not, and in which order.
 * If another organizer saved this tie since, 409: otherwise a second phone
 * still showing it undecided would overwrite the first decision, and the
 * standings would show the second order while the knockout holds the teams
 * autoFill placed from the first. Remaining gap: the check reads, then
 * set_tie_order() writes; two saves of one tie landing within those few
 * milliseconds can still both pass. Closing it means comparing inside the
 * RPC (a new signature, so a migration and a later one to drop the old) —
 * not worth it for two organizers tapping the same card at the same moment.
 *
 * Saving runs autoFill: the knockout slots the tie held fill now. Slots
 * already filled are never overwritten (autoFill only fills empty ones), so
 * changing a decided order afterwards needs the knockout fixed by hand.
 */

const Ids = z.array(z.string().uuid()).min(2).max(16);
const Body = z.object({
  teamIds: Ids,
  expected: z.object({ decided: z.boolean(), teamIds: Ids }),
});

const CHANGED_MESSAGE = "這個同分剛被其他主辦改過，請重新整理後再確認";

export async function POST(req: Request) {
  try {
    await requireUnlockedAdmin();
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
  try {
    const { teamIds, expected } = Body.parse(await req.json());
    if (new Set(teamIds).size !== teamIds.length) {
      return NextResponse.json({ error: "隊伍重複" }, { status: 400 });
    }
    const tournament = await getCurrentTournament();
    if (!tournament) return NextResponse.json({ error: "尚未建立賽事" }, { status: 404 });

    const matches = await listMatches(tournament.id);
    const sets = await listMatchSets(matches.map((m) => m.id));
    const tie = tiesToDecide(matches, sets, tieOrdersOf(tournament)).find((t) => sameSet(t.teamIds, teamIds));
    if (!tie) {
      return NextResponse.json(
        { error: "這幾隊已經不是同分了（可能有比分剛被修改），請重新整理後再試" },
        { status: 409 },
      );
    }
    if (tie.decided !== expected.decided || tie.teamIds.join(",") !== expected.teamIds.join(",")) {
      return NextResponse.json({ error: CHANGED_MESSAGE }, { status: 409 });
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
