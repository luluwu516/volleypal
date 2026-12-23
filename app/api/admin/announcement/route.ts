import { NextResponse } from "next/server";
import { z } from "zod";
import { errorText, jsonError, unlockedAdminOr } from "@/lib/auth/guard";
import { supabaseAdmin } from "@/lib/supabase/server";

const Body = z.object({
  tournamentId: z.string().uuid(),
  body: z.string().trim().min(1).max(500),
  level: z.enum(["info", "warn", "urgent"]).default("info"),
  expiresAt: z.string().datetime({ offset: true }).optional(),
});

export async function POST(req: Request) {
  try {
    const guard = await unlockedAdminOr();
    if ("response" in guard) return guard.response;
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      return jsonError(field === "body" ? "訊息要 1–500 字" : "資料格式不正確", 400);
    }
    const b = parsed.data;
    const { error } = await supabaseAdmin().from("announcements").insert({
      tournament_id: b.tournamentId,
      body: b.body,
      level: b.level,
      expires_at: b.expiresAt ?? null,
    });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("POST /api/admin/announcement failed", e);
    return jsonError(`發佈失敗：${errorText(e)}`, 500);
  }
}
