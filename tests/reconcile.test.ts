import { describe, it, expect } from "vitest";
import {
  dbEntry,
  isTimestampHeader,
  parsePastedTimestamp,
  parseTsv,
  pastedEntry,
  reconcile,
  serialToIso,
  sheetEntries,
  sheetRowKey,
  type DbEntry,
  type SheetEntry,
} from "../lib/reconcile";
import type { SheetData } from "../lib/google/sheets";

describe("timestamps", () => {
  it("recognises the response sheet's timestamp header in common locales", () => {
    expect(isTimestampHeader("時間戳記")).toBe(true);
    expect(isTimestampHeader("Timestamp")).toBe(true);
    expect(isTimestampHeader(" 时间戳记 ")).toBe(true);
    expect(isTimestampHeader("姓名")).toBe(false);
  });

  it("serial number (days since 1899-12-30, spreadsheet-local) → UTC ISO", () => {
    // 2026-12-21 23:39:05 in Los Angeles (PST, UTC-8) = 2026-12-22T07:39:05Z
    const serial = 46377 + (23 * 3600 + 39 * 60 + 5) / 86400;
    expect(serialToIso(serial, "America/Los_Angeles")).toBe("2026-12-22T07:39:05.000Z");
    // Same wall clock in Taipei (UTC+8).
    expect(serialToIso(serial, "Asia/Taipei")).toBe("2026-12-21T15:39:05.000Z");
  });

  it("pasted timestamps: the formats Sheets displays, read in the given zone", () => {
    const tz = "America/Los_Angeles";
    expect(parsePastedTimestamp("2026/12/21 下午 11:39:05", tz)).toBe("2026-12-22T07:39:05.000Z");
    expect(parsePastedTimestamp("2026/12/21 上午 9:05:00", tz)).toBe("2026-12-21T17:05:00.000Z");
    expect(parsePastedTimestamp("2026/12/21 上午 12:05:00", tz)).toBe("2026-12-21T08:05:00.000Z");
    expect(parsePastedTimestamp("2026/12/21 23:39:05", tz)).toBe("2026-12-22T07:39:05.000Z");
    expect(parsePastedTimestamp("12/21/2026 23:39:05", tz)).toBe("2026-12-22T07:39:05.000Z");
    expect(parsePastedTimestamp("12/21/2026 11:39:05 PM", tz)).toBe("2026-12-22T07:39:05.000Z");
    expect(parsePastedTimestamp("2026-12-21 23:39", tz)).toBe("2026-12-22T07:39:00.000Z");
    expect(parsePastedTimestamp("昨天晚上", tz)).toBeNull();
    expect(parsePastedTimestamp("", tz)).toBeNull();
  });
});

const sheet = (over: Partial<SheetData> = {}): SheetData => ({
  title: "表單回應 1",
  timeZone: "America/Los_Angeles",
  headers: ["時間戳記", "姓名 / Legal Name", "Email", "生日"],
  rows: [
    { rowNumber: 2, cells: ["2026/12/21 下午 11:39:05", "王小明", "Ming@Example.com", "1990/6/15"], serial: 46377.98547453704 },
    { rowNumber: 3, cells: ["", "", "", ""], serial: null },
    { rowNumber: 4, cells: ["2026/12/22 上午 8:00:00", "李大華", "", ""], serial: 46378 + 8 / 24 },
  ],
  ...over,
});

describe("sheet rows → entries", () => {
  it("drops blank rows, keeps the row number, leaves out the timestamp column and empty answers", () => {
    const es = sheetEntries("registration", sheet());
    expect(es).toHaveLength(2);
    expect(es[0]).toMatchObject({
      rowNumber: 2,
      submittedAt: "2026-12-22T07:39:05.000Z",
      responses: { "姓名 / Legal Name": ["王小明"], Email: ["Ming@Example.com"], 生日: ["1990/6/15"] },
      email: "ming@example.com",
      label: "王小明",
    });
    expect(es[1].responses).toEqual({ "姓名 / Legal Name": ["李大華"] });
    expect(es[1].email).toBeNull();
  });

  it("team form: labelled by team name, email is the captain's", () => {
    const es = sheetEntries(
      "team_registration",
      sheet({
        headers: ["時間戳記", "隊伍名稱", "隊長姓名", "隊長 Email", "隊員 2 姓名", "隊員 2 Email"],
        rows: [{ rowNumber: 2, cells: ["x", "排球魂", "王", "cap@x.com", "李", "p2@x.com"], serial: 46377.5 }],
      }),
    );
    expect(es[0].label).toBe("排球魂");
    expect(es[0].email).toBe("cap@x.com");
  });

  it("a timestamp cell that isn't a number has no time (can't be matched)", () => {
    const es = sheetEntries("waiver", sheet({ rows: [{ rowNumber: 2, cells: ["?", "A", "a@x.com", ""], serial: "?" }] }));
    expect(es[0].submittedAt).toBeNull();
  });

  it("row keys: stable, per form type, ignore the timestamp cell, differ by content", () => {
    const a = sheetRowKey("registration", ["2026/12/21 下午 11:39:05", "王", "a@x.com"], 0);
    expect(a).toMatch(/^sheet:registration:[0-9a-f]{16}$/);
    expect(sheetRowKey("registration", ["12/21/2026 23:39:05", "王", "a@x.com"], 0)).toBe(a);
    expect(sheetRowKey("waiver", ["x", "王", "a@x.com"], 0)).not.toBe(a);
    expect(sheetRowKey("registration", ["x", "王", "b@x.com"], 0)).not.toBe(a);
  });
});

const S = (rowNumber: number, submittedAt: string | null, email: string | null = null): SheetEntry => ({
  key: `k${rowNumber}`,
  rowNumber,
  submittedAt,
  responses: {},
  email,
  label: `row${rowNumber}`,
});
const D = (id: string, submitted_at: string | null, status = "applied", email: string | null = null): DbEntry => ({
  id,
  status: status as DbEntry["status"],
  review_reason: status === "needs_review" ? "parse_error" : null,
  submitted_at,
  email,
  label: id,
});

describe("reconcile", () => {
  it("matches within 2 seconds (the sheet keeps whole seconds, Google's timestamp has ms)", () => {
    const r = reconcile(
      [S(2, "2026-12-22T07:39:05.000Z"), S(3, "2026-12-22T08:00:00.000Z")],
      [D("a", "2026-12-22T07:39:05.734Z"), D("b", "2026-12-22T08:00:01.900Z")],
    );
    expect(r.matched.map((m) => [m.sheet.rowNumber, m.db.id])).toEqual([
      [2, "a"],
      [3, "b"],
    ]);
    expect(r.missing).toEqual([]);
    expect(r.counts).toEqual({ sheet: 2, db: 2 });
  });

  it("a sheet row with nothing near it is missing — the trigger never delivered it", () => {
    const r = reconcile(
      [S(2, "2026-12-22T07:39:05.000Z"), S(3, "2026-12-22T07:39:09.000Z")],
      [D("a", "2026-12-22T07:39:05.100Z")],
    );
    expect(r.missing.map((s) => s.rowNumber)).toEqual([3]);
  });

  it("same second, two people: email decides; a submission can't match two rows", () => {
    const r = reconcile(
      [S(2, "2026-12-22T07:39:05.000Z", "b@x.com"), S(3, "2026-12-22T07:39:05.000Z", "a@x.com")],
      [D("A", "2026-12-22T07:39:05.000Z", "applied", "a@x.com"), D("B", "2026-12-22T07:39:05.400Z", "applied", "b@x.com")],
    );
    expect(r.matched.map((m) => [m.sheet.rowNumber, m.db.id]).sort()).toEqual([
      [2, "B"],
      [3, "A"],
    ]);
    const one = reconcile([S(2, "2026-12-22T07:39:05.000Z"), S(3, "2026-12-22T07:39:05.000Z")], [D("A", "2026-12-22T07:39:05.000Z")]);
    expect(one.matched).toHaveLength(1);
    expect(one.missing).toHaveLength(1);
  });

  it("nearest wins when two candidates are in range", () => {
    const r = reconcile(
      [S(2, "2026-12-22T07:39:05.000Z")],
      [D("far", "2026-12-22T07:39:06.900Z"), D("near", "2026-12-22T07:39:05.200Z")],
    );
    expect(r.matched[0].db.id).toBe("near");
    expect(r.extra.map((d) => d.id)).toEqual(["far"]);
  });

  it("rows without a time are missing; submissions without a time are extra", () => {
    const r = reconcile([S(2, null)], [D("x", null)]);
    expect(r.missing).toHaveLength(1);
    expect(r.extra).toHaveLength(1);
  });

  it("a row brought in from the sheet matches by its key, even with no usable time", () => {
    const s = { ...S(2, null), key: "sheet:registration:0123456789abcdef" };
    const d = { ...D("imp", null), form_response_id: "sheet:registration:0123456789abcdef" };
    const r = reconcile([s, S(3, "2026-12-22T07:39:05.000Z")], [d, D("other", "2026-12-22T07:39:05.000Z")]);
    expect(r.matched.map((m) => [m.sheet.rowNumber, m.db.id])).toEqual([
      [2, "imp"],
      [3, "other"],
    ]);
    expect(r.missing).toEqual([]);
  });

  it("an edited response: the sheet row (now at the edit time) matches the edit; the original is extra", () => {
    // Google rewrites the row in place and moves its timestamp to the edit.
    // Both submissions are stored (Apps Script keys them by response ID +
    // submit time), so nothing shows as missing.
    const r = reconcile(
      [S(2, "2027-01-11T09:30:00.000Z", "cap@x.com")],
      [
        D("original", "2027-01-10T18:00:00.412Z", "applied", "cap@x.com"),
        D("edit", "2027-01-11T09:30:00.731Z", "needs_review", "cap@x.com"),
      ],
    );
    expect(r.matched.map((m) => [m.sheet.rowNumber, m.db.id])).toEqual([[2, "edit"]]);
    expect(r.missing).toEqual([]);
    expect(r.extra.map((d) => d.id)).toEqual(["original"]);
    // Until an admin handles it (e.g. 以新名單取代), the edit is listed as not applied.
    expect(r.notApplied.map((d) => d.id)).toEqual(["edit"]);
  });

  it("not applied: every stored submission that isn't applied, matched or not", () => {
    const r = reconcile(
      [S(2, "2026-12-22T07:39:05.000Z")],
      [D("a", "2026-12-22T07:39:05.000Z", "needs_review"), D("m", null, "received"), D("ok", null, "applied"), D("ig", null, "ignored")],
    );
    expect(r.notApplied.map((d) => d.id)).toEqual(["a", "m", "ig"]);
  });
});

describe("dbEntry: a stored submission as reconcile sees it", () => {
  it("email and label come from the stored responses, like a sheet row's", () => {
    expect(
      dbEntry("registration", {
        id: "1",
        status: "applied",
        review_reason: null,
        submitted_at: "2026-12-22T07:39:05.000Z",
        responses: { "姓名 / Legal Name": ["王小明"], Email: [" Ming@Example.com "] },
      }),
    ).toEqual({
      id: "1",
      status: "applied",
      review_reason: null,
      submitted_at: "2026-12-22T07:39:05.000Z",
      email: "ming@example.com",
      label: "王小明",
      form_response_id: null,
    });
  });

  it("responses that aren't a map (an unparsed body) still make an entry", () => {
    const e = dbEntry("registration", {
      id: "2",
      status: "needs_review",
      review_reason: "parse_error",
      submitted_at: null,
      responses: { _unparsed_body: "garbage" },
    });
    expect(e.email).toBeNull();
    expect(e.label).toBe("(無姓名)");
  });
});

describe("pasting a row copied from Sheets", () => {
  it("TSV: tabs split cells; quoted cells may hold tabs, newlines and doubled quotes", () => {
    expect(parseTsv("a\tb\tc\n")).toEqual([["a", "b", "c"]]);
    expect(parseTsv('a\t"line1\nline2"\t"say ""hi"""\r\nx\ty')).toEqual([
      ["a", "line1\nline2", 'say "hi"'],
      ["x", "y"],
    ]);
    expect(parseTsv("")).toEqual([]);
  });

  const headers = ["時間戳記", "姓名 / Legal Name", "Email"];

  it("header + row → the same entry a sheet read would give (same key), with the pasted time", () => {
    const p = pastedEntry("registration", headers, ["2026/12/21 下午 11:39:05", "王小明", "ming@example.com"], "America/Los_Angeles");
    expect(p.warnings).toEqual([]);
    expect(p.entry).toMatchObject({
      key: sheetRowKey("registration", ["", "王小明", "ming@example.com"], 0),
      submittedAt: "2026-12-22T07:39:05.000Z",
      responses: { "姓名 / Legal Name": ["王小明"], Email: ["ming@example.com"] },
      email: "ming@example.com",
      label: "王小明",
    });
  });

  it("warns when the cell count doesn't match the header, or the time can't be read", () => {
    const short = pastedEntry("registration", headers, ["2026/12/21 23:39:05", "王小明"], "America/Los_Angeles");
    expect(short.warnings).toContain("貼上的資料有 2 格，標題列有 3 格，請確認是不是複製了整列");
    const noTime = pastedEntry("registration", headers, ["?", "王小明", "m@x.com"], "America/Los_Angeles");
    expect(noTime.entry?.submittedAt).toBeNull();
    expect(noTime.warnings).toContain("讀不懂時間戳記「?」，會用送出的時間");
  });

  it("a whole copied row carries trailing empty columns: same key, no warning", () => {
    const p = pastedEntry("registration", headers, ["2026/12/21 23:39:05", "王小明", "ming@example.com", "", "", ""], "America/Los_Angeles");
    expect(p.warnings).toEqual([]);
    expect(p.entry?.key).toBe(sheetRowKey("registration", ["x", "王小明", "ming@example.com"], 0));
    expect(sheetRowKey("registration", ["x", "王", ""], 0)).toBe(sheetRowKey("registration", ["x", "王"], 0));
  });

  it("more filled cells than headers → warning", () => {
    const p = pastedEntry("registration", headers, ["2026/12/21 23:39:05", "王小明", "m@x.com", "多的"], "America/Los_Angeles");
    expect(p.warnings).toContain("貼上的資料有 4 格，標題列有 3 格，請確認是不是複製了整列");
  });

  it("no timestamp column: fine, no time", () => {
    const p = pastedEntry("waiver", ["姓名", "Email"], ["王", "w@x.com"], "America/Los_Angeles");
    expect(p.entry?.submittedAt).toBeNull();
    expect(p.warnings).toEqual([]);
  });

  it("an empty row is refused", () => {
    expect(pastedEntry("waiver", ["姓名", "Email"], ["", " "], "America/Los_Angeles").error).toBe("這一列是空的");
  });
});
