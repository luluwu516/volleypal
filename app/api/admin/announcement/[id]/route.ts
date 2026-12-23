import { NextResponse } from "next/server";
import { z } from "zod";
import { errorText, jsonError, unlockedAdminOr } from "@/lib/auth/guard";
import { supabaseAdmin } from "@/lib/supabase/server";

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const guard = await unlockedAdminOr();
    if ("response" in guard) return guard.response;
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return jsonError("找不到這則公告", 404);
    const { error } = await supabaseAdmin().from("announcements").delete().eq("id", id);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("DELETE /api/admin/announcement failed", e);
    return jsonError(`刪除失敗：${errorText(e)}`, 500);
  }
}
