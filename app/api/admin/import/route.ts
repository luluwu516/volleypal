import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminSession } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { findAdminByPin } from "@/lib/auth/pin";
import { tryRateLimit, clientIp } from "@/lib/rateLimit";
import { DATA_TABLES, FORMAT_VERSION, snapshotBeforeChange } from "@/lib/backup";

// Backup restore: takes a JSON payload matching /api/admin/export's output
// and replaces the CURRENT tournament wholesale.
//
// Flow: snapshot the existing tournament into import_backups → hand the
// payload to the `import_tournament_payload` RPC which wipes and re-inserts
// every table in a single Postgres transaction. If any row fails (bad enum,
// orphan FK), Postgres rolls back the whole thing and the snapshot is still
// on tape. The scoring audit (score_edits) isn't in backups; the RPC keeps
// this database's rows for every match the backup also has (0006).
//
// PIN-gated (same admin) + rate-limited because this is the most
// destructive operation in the app.

const Row = z.record(z.string(), z.unknown());
const Body = z.object({
  pin: z.string().min(4).max(32),
  // Only backups of this app version (D22). The RPC refuses others too; this
  // check just turns that into a readable message before any snapshot work.
  payload: z.object({
    format_version: z.literal(FORMAT_VERSION, {
      error: `只能匯入格式版本 ${FORMAT_VERSION} 的備份。較舊的備份請用歷屆備份檢視頁查看。`,
    }),
    tournament: Row,
    // Every table of lib/backup.ts; one missing from an older file is empty.
    ...Object.fromEntries(DATA_TABLES.map((t) => [t, z.array(Row).default([])])),
  }),
});

export async function POST(req: Request) {
  const sess = await getAdminSession();
  if (!sess.adminId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (sess.locked) {
    return NextResponse.json({ error: "locked" }, { status: 403 });
  }
  if (!(await tryRateLimit(`import:${clientIp(req)}`, 5, 60))) {
    return NextResponse.json(
      { error: "嘗試次數過多,請稍後再試" },
      { status: 429 },
    );
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "備份檔格式不正確" },
      { status: 400 },
    );
  }
  const body = parsed.data;
  const admin = await findAdminByPin(body.pin);
  if (!admin || admin.id !== sess.adminId) {
    return NextResponse.json({ error: "PIN 不正確" }, { status: 401 });
  }

  const db = supabaseAdmin();
  const tournament = body.payload.tournament as { id?: string };
  if (!tournament.id) {
    return NextResponse.json(
      { error: "payload 缺少 tournament.id" },
      { status: 400 },
    );
  }

  // Auto-snapshot before we touch anything: the "put back what was there"
  // tape. Manual recovery: query import_backups by created_at, re-POST the
  // payload column to /api/admin/import.
  const snapshotError = await snapshotBeforeChange(
    db,
    sess.adminId,
    `before import of ${tournament.id}`,
  );
  if (snapshotError) {
    return NextResponse.json({ error: snapshotError, stage: "snapshot" }, { status: 500 });
  }

  // Single-shot transactional import. On any failure inside the RPC (bad
  // enum, orphan FK, missing required column), Postgres rolls back the wipe
  // + partial inserts so the old tournament is only gone if the new one
  // fully lands.
  const { data: result, error: rpcErr } = await db.rpc(
    "import_tournament_payload",
    { payload: body.payload },
  );
  if (rpcErr) {
    return NextResponse.json(
      {
        error: `匯入失敗,已保留原資料:${rpcErr.message}`,
        stage: "rpc",
        code: rpcErr.code,
        details: rpcErr.details,
      },
      { status: 400 },
    );
  }

  return NextResponse.json({
    ok: true,
    tournament_id: tournament.id,
    ...(result as Record<string, unknown>),
  });
}
