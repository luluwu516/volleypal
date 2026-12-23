/**
 * Reconciling a form's response sheet with form_submissions (D9, D21). Pure.
 *
 * The sheet holds no Google response id — only a 時間戳記 column and the
 * answers — so rows are matched to stored submissions by time (2026-12
 * decision): the sheet's timestamp and submitted_at (Google's timestamp for
 * the same response, sent by Apps Script) within 2 seconds; when several
 * candidates are that close, the one with the same email, then the nearest.
 *
 * Two problems come out of it:
 *   missing     a sheet row with no stored submission → the trigger never
 *               delivered it (2026: the registration trigger was dead for
 *               about six weeks and nobody noticed)
 *   notApplied  a stored submission waiting on an admin: needs_review, or
 *               stuck in 'received' (the review list). Ignored ones are an
 *               admin's decision already, so they are only counted.
 *
 * Apps Script's mocked test event sends "now" as submitted_at, so a test
 * submission never matches a sheet row: it shows up as extra, harmlessly.
 */

import { createHash } from "node:crypto";
import { fromZonedTime } from "date-fns-tz";
import type { FormType, SubmissionStatus } from "./db/types";
import { EMAIL_ALIASES, NAME_ALIASES, normalizeEmail, pick, type ResponseMap } from "./forms/parse";
import type { SheetData } from "./google/sheets";
import { stuckCutoff } from "./forms/review";

export const MATCH_TOLERANCE_MS = 2000;

const TIMESTAMP_HEADERS = ["時間戳記", "时间戳记", "timestamp", "タイムスタンプ", "marca temporal"];

export function isTimestampHeader(h: string): boolean {
  return TIMESTAMP_HEADERS.includes(h.trim().toLowerCase());
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/**
 * A Sheets serial date (days since 1899-12-30, in the spreadsheet's own time
 * zone) → UTC ISO.
 *
 * shortcut: the night daylight saving time ends, 01:00–02:00 happens twice
 * and the serial can't say which; fromZonedTime always takes the first
 * (daylight time). A response sent in the second 01:xx then sits an hour
 * from its stored submission, so it shows as both missing and extra.
 * Decided not to fix (2026-12): at most one hour a year, and importing it
 * anyway only updates the same registration (individual), adds a
 * duplicate_team review item (team) or a second waiver for the same person.
 */
export function serialToIso(serial: number, timeZone: string): string {
  const wall = new Date(Math.round(Date.UTC(1899, 11, 30) + serial * 86_400_000));
  const local =
    `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}` +
    `T${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}:${pad(wall.getUTCSeconds())}.${pad(wall.getUTCMilliseconds(), 3)}`;
  return fromZonedTime(local, timeZone).toISOString();
}

/**
 * A timestamp as Sheets displays it, from a pasted row, read in `timeZone`.
 * The formats a zh-TW or en-US sheet shows: 2026/12/21 下午 11:39:05,
 * 2026/12/21 23:39:05, 2026-12-21 23:39, 12/21/2026 11:39:05 PM.
 */
export function parsePastedTimestamp(raw: string, timeZone: string): string | null {
  const s = raw.trim();
  let y: number, mo: number, d: number, rest: string;
  let m = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})\s+(.*)$/);
  if (m) {
    [y, mo, d, rest] = [+m[1], +m[2], +m[3], m[4]];
  } else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(.*)$/))) {
    [mo, d, y, rest] = [+m[1], +m[2], +m[3], m[4]];
  } else {
    return null;
  }
  let pm: boolean | null = null;
  rest = rest.trim();
  const zh = rest.match(/^(上午|下午)\s*(.*)$/);
  if (zh) {
    pm = zh[1] === "下午";
    rest = zh[2];
  }
  const en = rest.match(/^(.*?)\s*(AM|PM)$/i);
  if (en) {
    pm = en[2].toUpperCase() === "PM";
    rest = en[1];
  }
  const t = rest.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!t) return null;
  let h = +t[1];
  const mi = +t[2];
  const sec = t[3] ? +t[3] : 0;
  if (pm !== null) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (pm ? 12 : 0);
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) return null;
  const local = `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(sec)}`;
  const out = fromZonedTime(local, timeZone);
  return Number.isNaN(out.getTime()) ? null : out.toISOString();
}

/**
 * The form_response_id a row gets when an admin brings it in from the sheet
 * (one-click import or paste): derived from the answers, not the row number
 * (rows move when someone sorts the sheet) nor the timestamp cell (a pasted
 * one is formatted, an API one is a serial). Importing the same row twice —
 * a double tap, or paste after import — hits the unique index instead of
 * creating a second submission.
 */
export function sheetRowKey(formType: FormType, cells: string[], timestampIndex: number): string {
  const trimmed = cells.map((c, i) => (i === timestampIndex ? "" : c.trim()));
  // A whole row copied from Sheets carries every empty column to the right.
  while (trimmed.length > 0 && trimmed[trimmed.length - 1] === "") trimmed.pop();
  const content = trimmed.join("\t");
  const hash = createHash("sha1").update(`${formType}\n${content}`).digest("hex").slice(0, 16);
  return `sheet:${formType}:${hash}`;
}

export interface SheetEntry {
  key: string;
  rowNumber: number;
  submittedAt: string | null;
  /** As Apps Script would have sent it: title → [answer], unanswered left out. */
  responses: ResponseMap;
  email: string | null;
  label: string;
}

export interface DbEntry {
  id: string;
  status: SubmissionStatus;
  review_reason: string | null;
  submitted_at: string | null;
  /** When it reached us; a 'received' row older than STUCK_AFTER_MS is stuck. */
  received_at?: string | null;
  email: string | null;
  label: string;
  /** For rows brought in from the sheet, their key (sheetRowKey). */
  form_response_id?: string | null;
}

/** Who a submission is, for listing it: the team for team forms, else the person. */
function labelOf(formType: FormType, r: ResponseMap): string {
  if (formType === "team_registration") {
    const team = pick(r, ["隊伍名稱", "team name"]);
    if (team) return team;
  }
  return pick(r, NAME_ALIASES) ?? "(無姓名)";
}

function emailOf(r: ResponseMap): string | null {
  return normalizeEmail(pick(r, EMAIL_ALIASES));
}

function toResponses(headers: string[], cells: string[], timestampIndex: number): ResponseMap {
  const out: ResponseMap = {};
  headers.forEach((h, i) => {
    if (i === timestampIndex || !h) return;
    const v = (cells[i] ?? "").trim();
    if (v) out[h] = [v];
  });
  return out;
}

export function sheetEntries(formType: FormType, data: SheetData): SheetEntry[] {
  const ts = data.headers.findIndex(isTimestampHeader);
  const out: SheetEntry[] = [];
  for (const row of data.rows) {
    if (row.cells.every((c) => !c.trim())) continue;
    const responses = toResponses(data.headers, row.cells, ts);
    out.push({
      key: sheetRowKey(formType, row.cells, ts),
      rowNumber: row.rowNumber,
      submittedAt: typeof row.serial === "number" ? serialToIso(row.serial, data.timeZone) : null,
      responses,
      email: emailOf(responses),
      label: labelOf(formType, responses),
    });
  }
  return out;
}

export function dbEntry(
  formType: FormType,
  row: {
    id: string;
    status: SubmissionStatus;
    review_reason: string | null;
    submitted_at: string | null;
    received_at?: string | null;
    responses: unknown;
    form_response_id?: string | null;
  },
): DbEntry {
  const r =
    row.responses && typeof row.responses === "object" && !Array.isArray(row.responses)
      ? (Object.fromEntries(
          Object.entries(row.responses as Record<string, unknown>).map(([k, v]) => [
            k,
            Array.isArray(v) ? v.map(String) : [String(v ?? "")],
          ]),
        ) as ResponseMap)
      : {};
  return {
    id: row.id,
    status: row.status,
    review_reason: row.review_reason,
    submitted_at: row.submitted_at,
    received_at: row.received_at ?? null,
    email: emailOf(r),
    label: labelOf(formType, r),
    form_response_id: row.form_response_id ?? null,
  };
}

export interface ReconcileResult {
  matched: { sheet: SheetEntry; db: DbEntry }[];
  /** On the sheet, never stored: the trigger didn't deliver them. */
  missing: SheetEntry[];
  /** Waiting on an admin in the review list: needs_review, or stuck in 'received'. */
  notApplied: DbEntry[];
  /** Set aside by an admin (忽略): not a problem, only counted. */
  ignored: number;
  /** Stored with no sheet row: added by hand, Apps Script test runs. */
  extra: DbEntry[];
  /**
   * Rows whose answers are exactly those of a row already brought in from
   * the sheet (someone sent the same thing twice and the trigger missed
   * both). They share its key, so they can't be imported again, and they
   * aren't missing either: the content is in.
   */
  duplicateContent: SheetEntry[];
  counts: { sheet: number; db: number };
}

export function reconcile(sheet: SheetEntry[], db: DbEntry[], now: Date = new Date()): ReconcileResult {
  const toleranceMs = MATCH_TOLERANCE_MS;
  // Every (row, submission) pair close enough in time, best first: same
  // email before different, then nearer before farther. Taking them
  // greedily gives each side at most one partner.
  const sheetTaken = new Map<number, number>();
  const dbTaken = new Set<number>();
  // Rows an admin brought in from the sheet carry the row's key as their
  // form_response_id: an exact match, whatever their time says. Rows with
  // identical answers share a key; the one nearest the stored time is it.
  const time = (iso: string | null) => (iso ? Date.parse(iso) : NaN);
  const importedKeys = new Set<string>();
  db.forEach((de, d) => {
    const key = de.form_response_id;
    if (!key?.startsWith("sheet:")) return;
    importedKeys.add(key);
    let best = -1;
    let bestGap = Infinity;
    sheet.forEach((se, s) => {
      if (se.key !== key || sheetTaken.has(s)) return;
      const gap = Math.abs(time(se.submittedAt) - time(de.submitted_at));
      const g = Number.isNaN(gap) ? Number.MAX_VALUE : gap;
      if (best < 0 || g < bestGap) {
        best = s;
        bestGap = g;
      }
    });
    if (best >= 0) {
      sheetTaken.set(best, d);
      dbTaken.add(d);
    }
  });
  const pairs: { s: number; d: number; emailMiss: number; gap: number }[] = [];
  sheet.forEach((se, s) => {
    if (!se.submittedAt || sheetTaken.has(s)) return;
    const t = Date.parse(se.submittedAt);
    db.forEach((de, d) => {
      if (!de.submitted_at || dbTaken.has(d)) return;
      const gap = Math.abs(Date.parse(de.submitted_at) - t);
      if (gap > toleranceMs) return;
      pairs.push({ s, d, emailMiss: se.email && se.email === de.email ? 0 : 1, gap });
    });
  });
  pairs.sort((a, b) => a.emailMiss - b.emailMiss || a.gap - b.gap || a.s - b.s);
  for (const p of pairs) {
    if (sheetTaken.has(p.s) || dbTaken.has(p.d)) continue;
    sheetTaken.set(p.s, p.d);
    dbTaken.add(p.d);
  }
  return {
    matched: [...sheetTaken.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([s, d]) => ({ sheet: sheet[s], db: db[d] })),
    missing: sheet.filter((se, s) => !sheetTaken.has(s) && !importedKeys.has(se.key)),
    notApplied: db.filter(
      (d) =>
        d.status === "needs_review" ||
        // A row still 'received' may be mid-processing; only a stale one is stuck.
        (d.status === "received" && (!d.received_at || Date.parse(d.received_at) < Date.parse(stuckCutoff(now)))),
    ),
    ignored: db.filter((d) => d.status === "ignored").length,
    extra: db.filter((_, d) => !dbTaken.has(d)),
    duplicateContent: sheet.filter((se, s) => !sheetTaken.has(s) && importedKeys.has(se.key)),
    counts: { sheet: sheet.length, db: db.length },
  };
}

/**
 * Cells copied from Sheets arrive tab-separated, one row per line; a cell
 * holding a newline is wrapped in quotes with inner quotes doubled. A cell
 * that merely contains quotes is copied as is, so a leading quote opens a
 * quoted cell only if a closing quote follows that ends the cell (next comes
 * a tab, a line break or the end). Otherwise the quote is text: `"Ace" team`
 * stays `"Ace" team`, and a lone `"小明` doesn't swallow the rest of the row.
 */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let i = 0;
  const endRow = () => {
    row.push(cell);
    rows.push(row);
    row = [];
    cell = "";
  };
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 2;
        continue;
      }
      if (c === '"') {
        quoted = false;
        i++;
        continue;
      }
      cell += c;
      i++;
      continue;
    }
    if (c === '"' && cell === "" && closesQuotedCell(text, i)) {
      quoted = true;
    } else if (c === "\t") {
      row.push(cell);
      cell = "";
    } else if (c === "\r" && text[i + 1] === "\n") {
      endRow();
      i++;
    } else if (c === "\n" || c === "\r") {
      endRow();
    } else {
      cell += c;
    }
    i++;
  }
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}

/** Whether the quote at `open` starts a quoted cell: see parseTsv. */
function closesQuotedCell(text: string, open: number): boolean {
  for (let j = open + 1; j < text.length; j++) {
    if (text[j] !== '"') continue;
    if (text[j + 1] === '"') {
      j++;
      continue;
    }
    const next = text[j + 1];
    return next === undefined || next === "\t" || next === "\n" || next === "\r";
  }
  return false;
}

/** A pasted row, with its header, as the entry a sheet read would give. */
export function pastedEntry(
  formType: FormType,
  headers: string[],
  cells: string[],
  timeZone: string,
): { entry?: SheetEntry; warnings: string[]; error?: string } {
  if (cells.every((c) => !c.trim())) return { warnings: [], error: "這一列是空的" };
  const warnings: string[] = [];
  // Fewer cells than headers: part of the row. More: fine if the extras are
  // the empty columns a whole-row copy brings along.
  let filled = cells.length;
  while (filled > 0 && !cells[filled - 1].trim()) filled--;
  const count = cells.length < headers.length ? cells.length : filled;
  if (count !== headers.length && (cells.length < headers.length || filled > headers.length)) {
    warnings.push(`貼上的資料有 ${count} 格，標題列有 ${headers.length} 格，請確認是不是複製了整列`);
  }
  const ts = headers.findIndex(isTimestampHeader);
  let submittedAt: string | null = null;
  if (ts >= 0) {
    const raw = (cells[ts] ?? "").trim();
    submittedAt = parsePastedTimestamp(raw, timeZone);
    if (!submittedAt) warnings.push(`讀不懂時間戳記「${raw}」，會用送出的時間`);
  }
  const responses = toResponses(headers, cells, ts);
  return {
    entry: {
      key: sheetRowKey(formType, cells, ts),
      rowNumber: 0,
      submittedAt,
      responses,
      email: emailOf(responses),
      label: labelOf(formType, responses),
    },
    warnings,
  };
}
