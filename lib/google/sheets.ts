/**
 * Reads a Google Form's response spreadsheet through the Sheets API v4 (D9).
 *
 * The response tab is found by its first header — 時間戳記 / Timestamp, which
 * Google Forms always writes in column A — not by name, because the tab name
 * is localised and organisers add tabs of their own.
 *
 * Two reads of that tab: formatted values (what an admin sees, and what Apps
 * Script's namedValues would have carried) for the answers, and unformatted
 * serial numbers for the timestamp column, so time zone and locale
 * formatting never get in the way of matching (lib/reconcile).
 *
 * The fetch and the API base URL are injectable: unit tests pass a fake
 * fetch, and the local integration environment points GOOGLE_SHEETS_API_URL
 * at a fake server outside production (see sheetsApiUrl). Production uses
 * neither.
 */

import {
  decodeServiceAccountKey,
  fetchAccessToken,
  GoogleSetupError,
  type FetchFn,
  type ServiceAccountKey,
} from "./serviceAccount";
import { isTimestampHeader } from "../reconcile";

export interface SheetRow {
  /** 1-based, as the sheet shows it (the header is row 1). */
  rowNumber: number;
  cells: string[];
  /** Column A unformatted: a serial date number, or whatever text is there. */
  serial: number | string | null;
}

export interface SheetData {
  title: string;
  timeZone: string;
  headers: string[];
  rows: SheetRow[];
}

export interface SheetsReader {
  serviceAccountEmail: string;
  read(spreadsheetId: string): Promise<SheetData>;
}

const DEFAULT_API = "https://sheets.googleapis.com";

/** The bare id, or the id out of a pasted spreadsheet URL; null if neither. */
export function extractSheetId(input: string): string | null {
  const s = input.trim();
  const fromUrl = s.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/);
  if (fromUrl) return fromUrl[1];
  return /^[A-Za-z0-9_-]{20,}$/.test(s) ? s : null;
}

export function createSheetsReader({
  key,
  fetchFn = fetch,
  apiUrl = DEFAULT_API,
}: {
  key: ServiceAccountKey;
  fetchFn?: FetchFn;
  apiUrl?: string;
}): SheetsReader {
  const email = key.client_email;
  let token: string | null = null;

  async function get(path: string, params: [string, string][] = []): Promise<unknown> {
    token ??= await fetchAccessToken(key, fetchFn);
    const url = new URL(`${apiUrl.replace(/\/$/, "")}${path}`);
    for (const [k, v] of params) url.searchParams.append(k, v);
    let res: Response;
    try {
      res = await fetchFn(url.toString(), { headers: { Authorization: `Bearer ${token}` } });
    } catch {
      throw new GoogleSetupError("network", "連不上 Google Sheets，請稍後再試。");
    }
    const body = (await res.json().catch(() => ({}))) as {
      error?: { message?: string; status?: string; details?: { reason?: string }[] };
    };
    if (res.ok) return body;
    const reasons = [body.error?.status, ...(body.error?.details ?? []).map((d) => d.reason)];
    if (reasons.includes("SERVICE_DISABLED") || reasons.includes("ACCESS_NOT_CONFIGURED")) {
      throw new GoogleSetupError(
        "api_disabled",
        "service account 所在的 Google Cloud 專案還沒啟用 Google Sheets API。到 Google Cloud →「API 和服務」→「程式庫」搜尋 Google Sheets API 並啟用，幾分鐘後再試。",
      );
    }
    if (res.status === 403) {
      throw new GoogleSetupError(
        "not_shared",
        `這份試算表沒有分享給 service account。請打開試算表 →「共用」→ 加入 ${email}（檢視者），再重新對帳。`,
      );
    }
    if (res.status === 404) {
      throw new GoogleSetupError(
        "not_found",
        "找不到這份試算表。請到賽事設定確認 Sheet ID（網址 /spreadsheets/d/ 和 /edit 之間那段），也確認它沒有被刪除。",
      );
    }
    throw new GoogleSetupError(
      "other",
      `讀取試算表失敗（HTTP ${res.status}${body.error?.message ? `：${body.error.message}` : ""}）。`,
    );
  }

  const enc = (s: string) => encodeURIComponent(s);
  const quoted = (title: string) => `'${title.replace(/'/g, "''")}'`;

  return {
    serviceAccountEmail: email,
    async read(spreadsheetId) {
      const id = enc(spreadsheetId);
      const meta = (await get(`/v4/spreadsheets/${id}`, [
        ["fields", "properties.timeZone,sheets.properties.title"],
      ])) as { properties?: { timeZone?: string }; sheets?: { properties?: { title?: string } }[] };
      const titles = (meta.sheets ?? []).map((s) => s.properties?.title ?? "").filter(Boolean);
      if (titles.length === 0) {
        throw new GoogleSetupError("no_responses_tab", "這份試算表沒有任何分頁。");
      }
      const firstRows = (await get(
        `/v4/spreadsheets/${id}/values:batchGet`,
        titles.map((t) => ["ranges", `${quoted(t)}!A1:1`] as [string, string]),
      )) as { valueRanges?: { values?: unknown[][] }[] };
      const index = (firstRows.valueRanges ?? []).findIndex((vr) =>
        isTimestampHeader(String(vr.values?.[0]?.[0] ?? "")),
      );
      if (index < 0) {
        throw new GoogleSetupError(
          "no_responses_tab",
          "這份試算表裡找不到表單回應的分頁（第一欄標題是「時間戳記」或 Timestamp 的分頁）。請確認填的是表單的「回應試算表」，不是其他試算表。",
        );
      }
      const title = titles[index];
      const range = `/v4/spreadsheets/${id}/values/${enc(quoted(title))}`;
      const [formatted, serials] = (await Promise.all([
        get(range, [["valueRenderOption", "FORMATTED_VALUE"]]),
        get(range, [
          ["valueRenderOption", "UNFORMATTED_VALUE"],
          ["dateTimeRenderOption", "SERIAL_NUMBER"],
          ["majorDimension", "ROWS"],
        ]),
      ])) as { values?: unknown[][] }[];
      const values = formatted.values ?? [];
      const serialRows = serials.values ?? [];
      const headers = (values[0] ?? []).map((h) => String(h ?? "").trim());
      const rows: SheetRow[] = values.slice(1).map((r, i) => {
        // The API drops trailing empty cells; pad to the header width.
        const cells = headers.map((_, c) => String(r[c] ?? ""));
        for (let c = headers.length; c < r.length; c++) cells.push(String(r[c] ?? ""));
        const s = serialRows[i + 1]?.[0];
        return {
          rowNumber: i + 2,
          cells,
          serial: typeof s === "number" || typeof s === "string" ? s : null,
        };
      });
      return { title, timeZone: meta.properties?.timeZone ?? "UTC", headers, rows };
    },
  };
}

/** Where the access token is sent. Production always uses Google's: a mis-set
 *  GOOGLE_SHEETS_API_URL there would hand the token to another host. The
 *  override exists only for the local integration environment's fake server,
 *  which runs under `next dev`. */
export function sheetsApiUrl(env: { NODE_ENV?: string; GOOGLE_SHEETS_API_URL?: string }): string {
  if (env.NODE_ENV === "production") return DEFAULT_API;
  return env.GOOGLE_SHEETS_API_URL || DEFAULT_API;
}

/** The reader for this deployment, from its env. Throws not_configured / bad_key. */
export function sheetsReaderFromEnv(): SheetsReader {
  const key = decodeServiceAccountKey(process.env.GOOGLE_SERVICE_ACCOUNT_KEY);
  return createSheetsReader({
    key,
    apiUrl: sheetsApiUrl(process.env),
  });
}
