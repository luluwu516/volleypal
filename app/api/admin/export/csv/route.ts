import { NextResponse } from "next/server";
import { z } from "zod";
import { formatInTimeZone } from "date-fns-tz";
import { getAdminSession } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { tryRateLimit, clientIp } from "@/lib/rateLimit";
import { elementFromBirthday, signFromBirthday } from "@/lib/zodiac";
import { MBTI_TO_TEMPERAMENT } from "@/lib/mbti";
import type { MbtiTypeCode, Waiver } from "@/lib/db/types";
import { signedAtOf, waiversByRegistration } from "@/lib/waivers";
import { matchLabel, sourceLabel } from "@/lib/matchLabels";
import { csvDoc } from "@/lib/csv";

// Per-table CSV export for admin backup / paper printouts. `?kind=` picks
// which table to dump. Rationale for splitting from the JSON export: CSV is
// one-schema-per-file, so each table (roster / schedule / results / regs)
// downloads separately and opens cleanly in Excel / Google Sheets.
//
// Cells are written by lib/csv.ts (BOM, CRLF, formula-injection guard).
//
// Every read checks its error and the whole export fails with a 500: a CSV
// that silently lost a table (every team with no members, nobody signed)
// looks like a real roster on paper.

const TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";
const QuerySchema = z.object({
  kind: z.enum(["registrations", "teams", "schedule", "results"]),
});

function fmtTs(iso: string | null): string {
  if (!iso) return "";
  return formatInTimeZone(new Date(iso), TZ, "yyyy-MM-dd HH:mm");
}
function attrLabel(birthdayISO: string | null): {
  sign: string;
  element: string;
} {
  if (!birthdayISO) return { sign: "", element: "" };
  try {
    const d = new Date(birthdayISO + "T12:00:00");
    return {
      sign: signFromBirthday(d),
      element: elementFromBirthday(d),
    };
  } catch {
    return { sign: "", element: "" };
  }
}

export async function GET(req: Request) {
  const sess = await getAdminSession();
  if (!sess.adminId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (sess.locked) {
    return NextResponse.json({ error: "locked" }, { status: 403 });
  }
  if (!(await tryRateLimit(`export-csv:${sess.adminId}:${clientIp(req)}`, 20, 60))) {
    return NextResponse.json(
      { error: "匯出過於頻繁,請稍後再試" },
      { status: 429 },
    );
  }

  const { searchParams } = new URL(req.url);
  const parsed = QuerySchema.safeParse({ kind: searchParams.get("kind") });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "kind must be one of registrations|teams|schedule|results" },
      { status: 400 },
    );
  }
  const { kind } = parsed.data;

  const db = supabaseAdmin();
  let body: string;
  try {
    const tournament = ok(await db.from("tournaments").select("id").maybeSingle());
    if (!tournament) {
      return NextResponse.json({ error: "no tournament" }, { status: 404 });
    }
    const tid: string = tournament.id;
    switch (kind) {
      case "registrations":
        body = await buildRegistrationsCsv(db, tid);
        break;
      case "teams":
        body = await buildTeamsCsv(db, tid);
        break;
      case "schedule":
        body = await buildScheduleCsv(db, tid);
        break;
      case "results":
        body = await buildResultsCsv(db, tid);
        break;
    }
  } catch (e) {
    console.error("csv export failed", e);
    // PostgrestError isn't an Error instance.
    const message =
      typeof e === "object" && e && "message" in e
        ? String((e as { message: unknown }).message)
        : String(e);
    return NextResponse.json({ error: `匯出失敗：${message}` }, { status: 500 });
  }

  // Date rather than tournament.year, for the same reason as the JSON backup:
  // repeated exports during one tournament would otherwise all share a name
  // and silently overwrite each other in the browser's download folder.
  const day = formatInTimeZone(new Date(), TZ, "yyyyMMdd");
  const filename = `volleypal-${day}-${kind}.csv`;
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

type DB = ReturnType<typeof supabaseAdmin>;

/** A query's rows, or throw its error. */
function ok<T>({ data, error }: { data: T; error: unknown }): T {
  if (error) throw error;
  return data;
}

async function buildRegistrationsCsv(db: DB, tid: string): Promise<string> {
  const [data, waivers] = await Promise.all([
    db
      .from("registrations")
      .select(
        "id, name, preferred_name, email, phone, gender, birthday, position, mbti, skill_level, is_taiwanese, is_active, created_at",
      )
      .eq("tournament_id", tid)
      .order("created_at", { ascending: true })
      .then(ok),
    db.from("waivers").select("*").eq("tournament_id", tid).then(ok),
  ]);
  const signed = waiversByRegistration((waivers ?? []) as Waiver[]);
  const rows = (data ?? []).map((r) => {
    const { sign, element } = attrLabel(r.birthday);
    const waiverSignedAt = signedAtOf(signed, r.id);
    return [
      r.name,
      r.preferred_name ?? "",
      r.email ?? "",
      r.phone ?? "",
      r.gender ?? "",
      r.birthday ?? "",
      r.position ?? "",
      r.mbti ?? "",
      r.mbti ? MBTI_TO_TEMPERAMENT[r.mbti as MbtiTypeCode] : "",
      sign,
      element,
      r.skill_level ?? "",
      r.is_taiwanese ? "台灣" : "非台灣",
      waiverSignedAt ? fmtTs(waiverSignedAt) : "",
      r.is_active ? "是" : "否",
      fmtTs(r.created_at),
    ];
  });
  return csvDoc(
    [
      "姓名",
      "暱稱",
      "Email",
      "電話",
      "性別",
      "生日",
      "場上位置",
      "MBTI",
      "MBTI 氣質",
      "星座",
      "星座象",
      "實力",
      "國籍",
      "Waiver 簽署",
      "已確認",
      "報名時間",
    ],
    rows,
  );
}

async function buildTeamsCsv(db: DB, tid: string): Promise<string> {
  const teams = ok(
    await db
      .from("teams")
      .select("id, name, seed")
      .eq("tournament_id", tid)
      .order("seed", { ascending: true, nullsFirst: false }),
  );
  const teamIds = (teams ?? []).map((t) => t.id);
  if (teamIds.length === 0) {
    return csvDoc(
      ["隊伍", "成員姓名", "暱稱", "場上位置", "性別", "星座", "星座象", "MBTI"],
      [],
    );
  }
  const members = ok(
    await db.from("team_members").select("team_id, registration_id").in("team_id", teamIds),
  );
  const regs = ok(
    await db
      .from("registrations")
      .select("id, name, preferred_name, gender, birthday, position, mbti")
      .eq("tournament_id", tid),
  );
  const regById = new Map((regs ?? []).map((r) => [r.id, r]));

  const rows: unknown[][] = [];
  for (const t of teams ?? []) {
    const teamMembers = (members ?? []).filter((m) => m.team_id === t.id);
    if (teamMembers.length === 0) {
      rows.push([t.name, "", "", "", "", "", "", ""]);
      continue;
    }
    for (const m of teamMembers) {
      const r = regById.get(m.registration_id);
      if (!r) continue;
      const { sign, element } = attrLabel(r.birthday);
      rows.push([
        t.name,
        r.name,
        r.preferred_name ?? "",
        r.position ?? "",
        r.gender ?? "",
        sign,
        element,
        r.mbti ?? "",
      ]);
    }
  }
  return csvDoc(
    ["隊伍", "成員姓名", "暱稱", "場上位置", "性別", "星座", "星座象", "MBTI"],
    rows,
  );
}

async function buildScheduleCsv(db: DB, tid: string): Promise<string> {
  const matches = ok(
    await db
      .from("matches")
      .select(
        "scheduled_at, court, stage, group_label, tier, round, slot, team_a_id, team_b_id, team_a_from, team_b_from, referee_team_id, referee_from",
      )
      .eq("tournament_id", tid)
      .order("scheduled_at", { ascending: true, nullsFirst: false }),
  );
  const teams = ok(await db.from("teams").select("id, name").eq("tournament_id", tid));
  const teamName = new Map((teams ?? []).map((t) => [t.id, t.name]));

  const rows = (matches ?? []).map((m) => [
    fmtTs(m.scheduled_at),
    m.court ?? "",
    matchLabel(m),
    m.group_label ?? "",
    m.team_a_id ? teamName.get(m.team_a_id) ?? "?" : sourceLabel(m.team_a_from),
    m.team_b_id ? teamName.get(m.team_b_id) ?? "?" : sourceLabel(m.team_b_from),
    m.referee_team_id
      ? teamName.get(m.referee_team_id) ?? "?"
      : m.referee_from
        ? sourceLabel(m.referee_from)
        : "",
  ]);
  return csvDoc(
    ["時間", "場地", "階段", "群組", "隊 A", "隊 B", "裁判"],
    rows,
  );
}

async function buildResultsCsv(db: DB, tid: string): Promise<string> {
  const matches = ok(
    await db
      .from("matches")
      .select(
        "id, scheduled_at, court, stage, group_label, tier, round, slot, team_a_id, team_b_id, winner_team_id, status",
      )
      .eq("tournament_id", tid)
      .order("scheduled_at", { ascending: true, nullsFirst: false }),
  );
  const matchIds = (matches ?? []).map((m) => m.id);
  const sets =
    matchIds.length === 0
      ? []
      : ok(
          await db
            .from("match_sets")
            .select("match_id, set_no, score_a, score_b")
            .in("match_id", matchIds)
            .order("set_no", { ascending: true }),
        );
  const teams = ok(await db.from("teams").select("id, name").eq("tournament_id", tid));
  const teamName = new Map((teams ?? []).map((t) => [t.id, t.name]));

  const setsByMatch = new Map<
    string,
    { set_no: number; score_a: number; score_b: number }[]
  >();
  for (const s of sets ?? []) {
    const list = setsByMatch.get(s.match_id) ?? [];
    list.push(s);
    setsByMatch.set(s.match_id, list);
  }

  const rows = (matches ?? []).map((m) => {
    const ms = setsByMatch.get(m.id) ?? [];
    const findSet = (n: number) => ms.find((s) => s.set_no === n);
    const s1 = findSet(1);
    const s2 = findSet(2);
    const s3 = findSet(3);
    return [
      fmtTs(m.scheduled_at),
      m.court ?? "",
      matchLabel(m),
      m.team_a_id ? teamName.get(m.team_a_id) ?? "?" : "TBD",
      m.team_b_id ? teamName.get(m.team_b_id) ?? "?" : "TBD",
      s1?.score_a ?? "",
      s1?.score_b ?? "",
      s2?.score_a ?? "",
      s2?.score_b ?? "",
      s3?.score_a ?? "",
      s3?.score_b ?? "",
      m.status,
      m.winner_team_id ? teamName.get(m.winner_team_id) ?? "" : "",
    ];
  });
  return csvDoc(
    [
      "時間",
      "場地",
      "階段",
      "隊 A",
      "隊 B",
      "Set1 A",
      "Set1 B",
      "Set2 A",
      "Set2 B",
      "Set3 A",
      "Set3 B",
      "狀態",
      "勝隊",
    ],
    rows,
  );
}
