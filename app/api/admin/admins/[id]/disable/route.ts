import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { verifyAdminPin } from "@/lib/auth/pin";
import { tryRateLimit, clientIp } from "@/lib/rateLimit";

/**
 * Disable an admin (D18). Disabled rather than deleted, so confirmed_by,
 * score_edits.admin_id and import_backups.created_by keep saying who did
 * what. Takes effect on the admin's next request: getAdminSession() treats a
 * disabled admin as logged out.
 *
 * PIN-gated because there's no way back in the app — re-enabling would
 * need the developer.
 *
 * The self / last-admin rules and the write happen in the disable_admin RPC,
 * under a table lock (see its comment in 0001).
 */

const Body = z.object({ pin: z.string().min(1).max(32) });

const REFUSAL: Record<string, [number, string]> = {
  self: [409, "不能停用自己"],
  last_admin: [409, "不能停用最後一位管理員"],
  not_found: [404, "找不到這位管理員，或已經停用"],
  actor_disabled: [401, "你的帳號已被停用"],
};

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
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "請輸入 PIN" }, { status: 400 });
    }
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ error: "找不到這位管理員" }, { status: 404 });
    }
    if (!(await tryRateLimit(`admin-mgmt:${clientIp(req)}`, 5, 60))) {
      return NextResponse.json({ error: "嘗試次數過多,請稍後再試" }, { status: 429 });
    }
    if (!(await verifyAdminPin(sess.adminId, parsed.data.pin))) {
      return NextResponse.json({ error: "PIN 不正確" }, { status: 401 });
    }
    const { data, error } = await supabaseAdmin().rpc("disable_admin", {
      target: id,
      actor: sess.adminId,
    });
    if (error) throw error;
    if (data !== "ok") {
      const [status, message] = REFUSAL[data as string] ?? [400, String(data)];
      return NextResponse.json({ error: message, reason: data }, { status });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("disable admin failed", e);
    const message =
      typeof e === "object" && e && "message" in e
        ? String((e as { message: unknown }).message)
        : "error";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
