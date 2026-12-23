import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Every admin action on a waiver row (D10):
 *
 *   match   → attach an unmatched waiver to a registration (manual)
 *   unmatch → detach it again; the row returns to the 未配對 list. This is
 *             how a wrong match is undone — in 2026 an admin matched a
 *             waiver to the wrong player, v1 had deleted the original row on
 *             match, and the fix had to be made directly in the database.
 *   archive → v1's "delete". Takes an unmatched row off the list without
 *             losing it.
 *   restore → undo archive.
 *
 * All four are reversible, so none asks for a PIN (v1's delete did, because
 * it destroyed the only record of the signature).
 *
 * Each update is conditioned on the state the action expects, so two phones
 * acting on the same row can't, say, match it to two people: the second
 * update matches no row and gets a 409.
 */

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("match"), registration_id: z.string().uuid() }),
  z.object({ action: z.literal("unmatch") }),
  z.object({ action: z.literal("archive") }),
  z.object({ action: z.literal("restore") }),
]);

const STALE = "這筆 waiver 的狀態已經改變，請重新整理後再試";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const sess = await getAdminSession();
  if (!sess.adminId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (sess.locked) {
    return NextResponse.json({ error: "locked" }, { status: 403 });
  }

  try {
    const { id } = await params;
    const body = Body.parse(await req.json());
    const db = supabaseAdmin();
    const now = new Date().toISOString();

    const { data: waiver, error: wErr } = await db
      .from("waivers")
      .select("id, tournament_id")
      .eq("id", id)
      .maybeSingle();
    if (wErr) throw wErr;
    if (!waiver) {
      return NextResponse.json({ error: "找不到這筆 waiver" }, { status: 404 });
    }

    let update;
    switch (body.action) {
      case "match": {
        const { data: reg, error: rErr } = await db
          .from("registrations")
          .select("id, tournament_id")
          .eq("id", body.registration_id)
          .maybeSingle();
        if (rErr) throw rErr;
        if (!reg || reg.tournament_id !== waiver.tournament_id) {
          return NextResponse.json({ error: "找不到這位報名者" }, { status: 400 });
        }
        update = db
          .from("waivers")
          .update({
            registration_id: reg.id,
            match_method: "manual",
            matched_by: sess.adminId,
            matched_at: now,
          })
          .eq("id", id)
          .is("registration_id", null)
          .is("archived_at", null);
        break;
      }
      case "unmatch":
        update = db
          .from("waivers")
          .update({
            registration_id: null,
            match_method: null,
            matched_by: null,
            matched_at: null,
          })
          .eq("id", id)
          .not("registration_id", "is", null);
        break;
      case "archive":
        // Only unmatched rows: archiving a matched one would silently take a
        // player's signature away. Unmatch first, deliberately.
        update = db
          .from("waivers")
          .update({ archived_at: now, archived_by: sess.adminId })
          .eq("id", id)
          .is("registration_id", null)
          .is("archived_at", null);
        break;
      case "restore":
        update = db
          .from("waivers")
          .update({ archived_at: null, archived_by: null })
          .eq("id", id)
          .not("archived_at", "is", null);
        break;
    }

    const { data: changed, error: uErr } = await update.select("id");
    if (uErr) throw uErr;
    if (!changed || changed.length === 0) {
      return NextResponse.json({ error: STALE }, { status: 409 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("waiver action failed", e);
    const message =
      e instanceof Error
        ? e.message
        : typeof e === "object" && e && "message" in e
          ? String((e as { message: unknown }).message)
          : "error";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
