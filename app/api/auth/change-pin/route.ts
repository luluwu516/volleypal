import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { hashPin, newPinProblem, pinInUse, verifyAdminPin } from "@/lib/auth/pin";
import { tryRateLimit, clientIp } from "@/lib/rateLimit";

/**
 * An admin changes their own PIN (D18): old PIN + new PIN. Only your own —
 * there's no resetting someone else's; disable them and add them again.
 *
 * The session stays valid: it's keyed on the admin id, not the PIN.
 */

const Body = z.object({
  old_pin: z.string().min(1).max(32),
  new_pin: z.string(),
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
      return NextResponse.json({ error: "請輸入舊 PIN 和新 PIN" }, { status: 400 });
    }
    const { old_pin, new_pin } = parsed.data;
    if (!(await tryRateLimit(`admin-mgmt:${clientIp(req)}`, 5, 60))) {
      return NextResponse.json({ error: "嘗試次數過多,請稍後再試" }, { status: 429 });
    }
    if (!(await verifyAdminPin(sess.adminId, old_pin))) {
      return NextResponse.json({ error: "舊 PIN 不正確" }, { status: 401 });
    }
    const problem = newPinProblem(new_pin);
    if (problem) {
      return NextResponse.json({ error: `新${problem}` }, { status: 400 });
    }
    if (new_pin === old_pin) {
      return NextResponse.json({ error: "新 PIN 和舊 PIN 相同" }, { status: 400 });
    }
    if (await pinInUse(new_pin, sess.adminId)) {
      return NextResponse.json(
        { error: "這個 PIN 已經有人使用，請換一個" },
        { status: 409 },
      );
    }
    const { error } = await supabaseAdmin()
      .from("admins")
      .update({ pin_hash: await hashPin(new_pin) })
      .eq("id", sess.adminId);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("change pin failed", e);
    const message =
      typeof e === "object" && e && "message" in e
        ? String((e as { message: unknown }).message)
        : "error";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
