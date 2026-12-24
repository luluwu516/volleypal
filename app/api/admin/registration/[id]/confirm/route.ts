import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth/getSession";
import { refuseInTeamMode } from "@/lib/auth/individualModeOnly";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Admin promotes a waitlisted registration onto the active roster after
 * verifying payment. Cap enforcement lives here (not at webhook time) so
 * admins retain full control of which specific waitlist rows fill the slots.
 *
 * Reject reasons (all 400 with a `reason` code the UI can render):
 *   - waiver_missing: registrant hasn't signed the waiver form yet
 *   - roster_full: max_active_participants reached
 *   - non_tw_quota_full: promoting a non-TW would exceed max_non_taiwanese
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const sess = await getAdminSession();
  if (!sess.adminId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (sess.locked) {
    return NextResponse.json({ error: "locked" }, { status: 403 });
  }
  const teamMode = await refuseInTeamMode();
  if (teamMode) return teamMode;
  const { id } = await params;
  const db = supabaseAdmin();

  const { data: reg, error: regErr } = await db
    .from("registrations")
    .select("id, is_active")
    .eq("id", id)
    .maybeSingle();
  if (regErr) {
    return NextResponse.json({ error: regErr.message }, { status: 400 });
  }
  if (!reg) {
    return NextResponse.json({ error: "registration not found" }, { status: 404 });
  }
  if (reg.is_active) {
    // Already active — treat as no-op so the UI is safe to double-click.
    return NextResponse.json({ ok: true, noop: true });
  }
  // Signed = some non-archived waiver is matched to this registration (D10).
  const { count: waiverCount, error: wErr } = await db
    .from("waivers")
    .select("id", { count: "exact", head: true })
    .eq("registration_id", id)
    .is("archived_at", null);
  if (wErr) {
    return NextResponse.json({ error: wErr.message }, { status: 400 });
  }
  if (!waiverCount) {
    return NextResponse.json(
      { reason: "waiver_missing", message: "尚未簽署 waiver,無法確認" },
      { status: 400 },
    );
  }

  // Count and write under one lock (RPC confirm_registration, migration
  // 0007): two confirmations at once used to both see the last free seat.
  // Foreign rule: only the tournament scope caps confirmation; a team-scope
  // cap is enforced when teams are built, and "none" has no cap.
  const { data, error: rpcErr } = await db.rpc("confirm_registration", {
    p_registration_id: id,
    p_admin_id: sess.adminId,
  });
  if (rpcErr) {
    return NextResponse.json({ error: rpcErr.message }, { status: 400 });
  }
  const r = data as { status: string; count?: number; max?: number };
  switch (r.status) {
    case "ok":
      return NextResponse.json({ ok: true });
    case "already_active":
      return NextResponse.json({ ok: true, noop: true });
    case "not_found":
      return NextResponse.json({ error: "registration not found" }, { status: 404 });
    case "roster_full":
      return NextResponse.json(
        { reason: "roster_full", message: `球員列表已滿 ${r.count}/${r.max}` },
        { status: 400 },
      );
    case "non_tw_quota_full":
      return NextResponse.json(
        { reason: "non_tw_quota_full", message: `非台灣配額已滿 ${r.count}/${r.max}` },
        { status: 400 },
      );
    default:
      return NextResponse.json({ error: `unexpected status ${r.status}` }, { status: 500 });
  }
}
