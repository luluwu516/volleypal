import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { verifyAdminPin } from "@/lib/auth/pin";
import { tryRateLimit, clientIp } from "@/lib/rateLimit";
import { snapshotBeforeChange } from "@/lib/backup";
import {
  applyClearImplications,
  confirmNameMatches,
  newSeasonIssue,
  normalizeName,
} from "@/lib/newSeason";

/**
 * Start a new season (D17): clear this year's data from the one tournament
 * row and hand it to the next cup under its name and year, keeping its id
 * (D1).
 *
 * The page makes the admin download a backup before this can be reached, but
 * that's a client-side gate; the guarantee is here: the current state is
 * written to import_backups first, and nothing is cleared if that fails —
 * same as import.
 *
 * Confirmation is the admin's own PIN plus the CURRENT tournament name typed
 * out: the PIN proves intent, the name proves they read which tournament is
 * about to be cleared.
 */

const Body = z.object({
  pin: z.string().min(1).max(32),
  confirm_name: z.string().max(200),
  // The name and year shown on the page. The RPC refuses if either has moved
  // on, so a double submit or a second admin doesn't clear twice.
  expected_name: z.string().max(200),
  expected_year: z.number().int(),
  new_name: z.string().max(120),
  new_year: z.number().int().min(2000).max(2100),
  clear: z.object({
    registrations: z.boolean(),
    teams: z.boolean(),
    matches: z.boolean(),
    announcements: z.boolean(),
  }),
  reset: z.object({ venue: z.boolean(), links: z.boolean(), branding: z.boolean() }),
  disable_other_admins: z.boolean(),
});

const STALE = "賽事名稱或年份已經變更（可能已有人開始新一屆），請重新整理頁面";
const REFUSAL: Record<string, [number, string]> = {
  stale: [409, STALE],
  actor_disabled: [401, "你的帳號已被停用"],
  no_tournament: [404, "尚未建立賽事"],
};

function errorMessage(e: unknown): string {
  // PostgrestError isn't an Error instance.
  return typeof e === "object" && e && "message" in e
    ? String((e as { message: unknown }).message)
    : String(e);
}

export async function POST(req: Request) {
  const sess = await getAdminSession();
  if (!sess.adminId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (sess.locked) {
    return NextResponse.json({ error: "locked" }, { status: 403 });
  }
  try {
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "資料格式不正確" }, { status: 400 });
    }
    const body = parsed.data;
    if (!(await tryRateLimit(`new-season:${clientIp(req)}`, 5, 60))) {
      return NextResponse.json({ error: "嘗試次數過多,請稍後再試" }, { status: 429 });
    }
    if (!(await verifyAdminPin(sess.adminId, body.pin))) {
      return NextResponse.json({ error: "PIN 不正確" }, { status: 401 });
    }

    const db = supabaseAdmin();
    const { data: t, error: tErr } = await db
      .from("tournaments")
      .select("id, name, year")
      .maybeSingle();
    if (tErr) throw tErr;
    if (!t) {
      return NextResponse.json({ error: "尚未建立賽事" }, { status: 404 });
    }
    // Stale first: after a season starts the name usually changes, so a
    // double submit would otherwise read as a typo in the typed name.
    if (t.year !== body.expected_year || t.name !== body.expected_name) {
      return NextResponse.json({ error: STALE, reason: "stale" }, { status: 409 });
    }
    if (!confirmNameMatches(body.confirm_name, t.name)) {
      return NextResponse.json({ error: "賽事名稱不相符" }, { status: 400 });
    }
    const next = { name: normalizeName(body.new_name), year: body.new_year };
    const issue = newSeasonIssue(next, { name: t.name, year: t.year });
    if (issue) {
      return NextResponse.json({ error: issue }, { status: 400 });
    }

    const snapshotError = await snapshotBeforeChange(
      db,
      sess.adminId,
      `before new season (${t.name} ${t.year} → ${next.name} ${next.year})`,
    );
    if (snapshotError) {
      return NextResponse.json({ error: snapshotError, stage: "snapshot" }, { status: 500 });
    }

    const { effective } = applyClearImplications(body.clear);
    const { data, error } = await db.rpc("start_new_season", {
      p_actor: sess.adminId,
      p_expected_year: body.expected_year,
      p_expected_name: body.expected_name,
      p_new_name: next.name,
      p_new_year: next.year,
      p_clear_registrations: effective.registrations,
      p_clear_teams: effective.teams,
      p_clear_matches: effective.matches,
      p_clear_announcements: effective.announcements,
      p_reset_venue: body.reset.venue,
      p_reset_links: body.reset.links,
      p_reset_branding: body.reset.branding,
      p_disable_other_admins: body.disable_other_admins,
    });
    if (error) throw error;
    const result = data as {
      status: string;
      name?: string;
      year?: number;
      deleted?: Record<string, number>;
    };
    if (result.status !== "ok") {
      // bad_year / blank_name / unchanged were checked above by the same
      // rules; the RPC repeats them as the guarantee.
      const [status, message] = REFUSAL[result.status] ?? [400, result.status];
      return NextResponse.json({ error: message, reason: result.status }, { status });
    }
    return NextResponse.json({
      ok: true,
      name: result.name,
      year: result.year,
      deleted: result.deleted,
    });
  } catch (e) {
    console.error("new season failed", e);
    return NextResponse.json({ error: errorMessage(e) }, { status: 400 });
  }
}
