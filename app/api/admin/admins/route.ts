import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { hashPin, newPinProblem, pinInUse, verifyAdminPin } from "@/lib/auth/pin";
import { tryRateLimit, clientIp } from "@/lib/rateLimit";

/**
 * Add an admin (D18). Replaces "run scripts/hash-pin.mjs and paste the
 * INSERT into the SQL editor", which only the developer could do.
 *
 * There are no roles: a new admin can do everything, including adding and
 * disabling others. So the operator re-enters their own PIN — a phone left
 * unlocked on the scorer's table shouldn't be enough to mint an admin.
 */

const Body = z.object({
  name: z.string().trim().min(1, "請輸入名稱").max(40, "名稱太長"),
  pin: z.string(),
  confirm_pin: z.string().min(1).max(32),
});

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
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "格式不正確" },
        { status: 400 },
      );
    }
    const { name, pin, confirm_pin } = parsed.data;
    // Every PIN comparison here is a guess an attacker could make, so this
    // shares a budget with the other admin-management routes.
    if (!(await tryRateLimit(`admin-mgmt:${clientIp(req)}`, 5, 60))) {
      return NextResponse.json({ error: "嘗試次數過多,請稍後再試" }, { status: 429 });
    }
    if (!(await verifyAdminPin(sess.adminId, confirm_pin))) {
      return NextResponse.json({ error: "你的 PIN 不正確" }, { status: 401 });
    }
    const problem = newPinProblem(pin);
    if (problem) {
      return NextResponse.json({ error: `新管理員的${problem}` }, { status: 400 });
    }
    if (await pinInUse(pin)) {
      return NextResponse.json(
        { error: "這個 PIN 已經有人使用，請換一個" },
        { status: 409 },
      );
    }
    const { error } = await supabaseAdmin()
      .from("admins")
      .insert({ name, pin_hash: await hashPin(pin) });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("add admin failed", e);
    const message =
      typeof e === "object" && e && "message" in e
        ? String((e as { message: unknown }).message)
        : "error";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
