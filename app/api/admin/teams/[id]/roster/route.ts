import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUnlockedAdmin } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getCurrentTournament } from "@/lib/db/repository";
import { findAdminByPin } from "@/lib/auth/pin";
import { clientIp, tryRateLimit } from "@/lib/rateLimit";
import {
  rosterActionCheck,
  sameAsExpected,
  type RosterAction,
  type TeamSnapshot,
} from "@/lib/teamReview";

/**
 * Team review (D7): every admin action on one team in team mode.
 *
 *   confirm        payment for the whole team; size bounds + foreign quota
 *   unconfirm      reversible, no PIN; refused while the team is scheduled
 *   add_member     never past the upper bound; email must be free
 *   remove_member  plain confirm dialog, no PIN — the player can be added
 *                  again and their waiver goes back to unmatched, to be
 *                  matched again
 *   rename, set_captain
 *   withdraw       deletes every member's registration: irreversible, so
 *                  PIN + rate limit like the other such actions; refused
 *                  while the team is scheduled
 *
 * Each request carries what the admin's screen showed (`expected`). If the
 * team has moved since — another phone confirmed it, added someone, renamed
 * it — 409 and nothing changes. The rules are decided here from
 * team_review_snapshot(), and edit_team() writes only if that snapshot is
 * still what it is under the tournament lock.
 */

const Expected = z.object({
  confirmed: z.boolean(),
  memberIds: z.array(z.string().uuid()),
  name: z.string(),
  captainId: z.string().uuid().nullable(),
});

const Member = z.object({
  name: z.string().trim().min(1, "請填姓名").max(80),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email("email 格式不正確")),
  phone: z.string().trim().max(40).nullable().optional().transform((v) => v || null),
  gender: z.enum(["male", "female", "other"]).nullable(),
  is_taiwanese: z.boolean(),
});

const Body = z.intersection(
  z.object({ expected: Expected, pin: z.string().min(4).max(32).optional() }),
  z.discriminatedUnion("action", [
    z.object({ action: z.literal("confirm") }),
    z.object({ action: z.literal("unconfirm") }),
    z.object({ action: z.literal("add_member"), member: Member }),
    z.object({ action: z.literal("remove_member"), registration_id: z.string().uuid() }),
    z.object({ action: z.literal("rename"), name: z.string().trim().min(1, "請填隊名").max(60) }),
    z.object({ action: z.literal("set_captain"), registration_id: z.string().uuid() }),
    z.object({ action: z.literal("withdraw") }),
  ]),
);

const STALE = "這隊的狀態已經改變（可能是另一支手機剛操作過），請重新整理後再試";

function errorMessage(e: unknown): string {
  if (e instanceof z.ZodError) return e.issues[0]?.message ?? "輸入格式不正確";
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e && "message" in e) return String((e as { message: unknown }).message);
  return "error";
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let sess;
  try {
    sess = await requireUnlockedAdmin();
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }

  try {
    const { id } = await params;
    const body = Body.parse(await req.json());
    const { expected, pin, ...rest } = body;
    const action = rest as RosterAction;

    const tournament = await getCurrentTournament();
    if (tournament?.registration_mode !== "team") {
      return NextResponse.json(
        { error: "individual_mode", message: "隊伍審核只用在隊伍報名的賽事" },
        { status: 409 },
      );
    }

    if (action.action === "withdraw") {
      if (!pin) {
        return NextResponse.json(
          { error: "pin_required", message: "刪除隊伍會刪掉全隊的報名，請輸入 PIN 確認" },
          { status: 401 },
        );
      }
      if (!(await tryRateLimit(`team-withdraw:${clientIp(req)}`, 5, 60))) {
        return NextResponse.json({ error: "嘗試次數過多，請稍後再試" }, { status: 429 });
      }
      const admin = await findAdminByPin(pin);
      if (!admin || admin.id !== sess.adminId) {
        return NextResponse.json({ error: "PIN 不正確" }, { status: 401 });
      }
    }

    const db = supabaseAdmin();
    const { data: snapData, error: snapErr } = await db.rpc("team_review_snapshot", { p_team: id });
    if (snapErr) throw snapErr;
    const snap = snapData as TeamSnapshot | null;
    if (!snap || snap.team_id === undefined) {
      return NextResponse.json({ error: "找不到這支隊伍，可能已經被刪除" }, { status: 404 });
    }
    if (!sameAsExpected(snap, expected)) {
      return NextResponse.json({ error: STALE }, { status: 409 });
    }
    const check = rosterActionCheck(action, snap);
    if (check?.kind === "stale") {
      return NextResponse.json({ error: STALE }, { status: 409 });
    }
    if (check?.kind === "refused") {
      return NextResponse.json({ error: check.message }, { status: 422 });
    }

    const args =
      action.action === "add_member"
        ? action.member
        : action.action === "remove_member" || action.action === "set_captain"
          ? { registration_id: action.registration_id }
          : action.action === "rename"
            ? { name: action.name }
            : {};
    const { data, error } = await db.rpc("edit_team", {
      p_team: id,
      p_action: action.action,
      p_args: args,
      p_admin: sess.adminId,
      p_expect: snap,
    });
    if (error) throw error;
    const result = data as { status: "ok" | "stale" | "refused"; message?: string; waivers_linked?: number };
    if (result.status === "stale") {
      return NextResponse.json({ error: STALE }, { status: 409 });
    }
    if (result.status === "refused") {
      return NextResponse.json({ error: result.message }, { status: 422 });
    }
    return NextResponse.json({ ok: true, waiversLinked: result.waivers_linked ?? 0 });
  } catch (e) {
    console.error("team roster action failed", e);
    return NextResponse.json({ error: errorMessage(e) }, { status: 400 });
  }
}
