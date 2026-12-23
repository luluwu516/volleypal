import { NextResponse } from "next/server";
import { requireUnlockedAdmin } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getCurrentTournament } from "@/lib/db/repository";
import { MAX_LOGO_BYTES, checkLogo, toBase64 } from "@/lib/logo";

/**
 * D25: upload (POST, multipart field "file") or remove (DELETE) the cup's
 * logo. No PIN: uploading again undoes either.
 *
 * The type is decided by the file's bytes (lib/logo.ts), never by its name
 * or the Content-Type the browser claims, so a renamed SVG is refused.
 */

function errorMessage(e: unknown): string {
  return typeof e === "object" && e && "message" in e
    ? String((e as { message: unknown }).message)
    : String(e);
}

async function guard(): Promise<Response | null> {
  try {
    await requireUnlockedAdmin();
    return null;
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}

export async function POST(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  try {
    // Refuse an obviously oversized body before reading it into memory. The
    // multipart wrapping adds a little, hence the slack; the exact limit is
    // checked on the file itself below.
    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > MAX_LOGO_BYTES + 16 * 1024) {
      return NextResponse.json(
        { error: `檔案超過 200KB 上限。請先縮小圖片再上傳。` },
        { status: 413 },
      );
    }
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof Blob)) {
      return NextResponse.json({ error: "沒有收到檔案" }, { status: 400 });
    }
    if (file.size > MAX_LOGO_BYTES) {
      return NextResponse.json(
        { error: `檔案 ${Math.ceil(file.size / 1024)}KB，超過 200KB 上限。請先縮小圖片再上傳。` },
        { status: 413 },
      );
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const check = checkLogo(bytes);
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 });

    const tournament = await getCurrentTournament();
    if (!tournament) return NextResponse.json({ error: "尚未建立賽事" }, { status: 404 });

    const { error } = await supabaseAdmin()
      .from("tournament_logos")
      .upsert({
        tournament_id: tournament.id,
        mime: check.mime,
        data: toBase64(bytes),
        updated_at: new Date().toISOString(),
      });
    if (error) throw error;
    return NextResponse.json({ ok: true, mime: check.mime, bytes: bytes.length });
  } catch (e) {
    return NextResponse.json({ error: errorMessage(e) }, { status: 500 });
  }
}

export async function DELETE() {
  const denied = await guard();
  if (denied) return denied;
  try {
    const tournament = await getCurrentTournament();
    if (!tournament) return NextResponse.json({ error: "尚未建立賽事" }, { status: 404 });
    const { error } = await supabaseAdmin()
      .from("tournament_logos")
      .delete()
      .eq("tournament_id", tournament.id);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: errorMessage(e) }, { status: 500 });
  }
}
