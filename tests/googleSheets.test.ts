import { describe, it, expect } from "vitest";
import { generateKeyPairSync, createVerify } from "node:crypto";
import {
  decodeServiceAccountKey,
  fetchAccessToken,
  GoogleSetupError,
  signJwt,
} from "../lib/google/serviceAccount";
import { createSheetsReader, extractSheetId, sheetsApiUrl } from "../lib/google/sheets";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const keyJson = {
  type: "service_account",
  client_email: "vp-socal@proj.iam.gserviceaccount.com",
  private_key: pem,
  token_uri: "https://oauth2.example/token",
};
const b64 = Buffer.from(JSON.stringify(keyJson)).toString("base64");

describe("service account key", () => {
  it("decodes base64 JSON", () => {
    expect(decodeServiceAccountKey(b64)).toEqual({
      client_email: keyJson.client_email,
      private_key: pem,
      token_uri: keyJson.token_uri,
    });
  });

  it("defaults token_uri to Google's", () => {
    const { token_uri: _, ...rest } = keyJson;
    void _;
    expect(decodeServiceAccountKey(Buffer.from(JSON.stringify(rest)).toString("base64")).token_uri).toBe(
      "https://oauth2.googleapis.com/token",
    );
  });

  it("missing → not_configured; garbage or a JSON without the fields → bad_key, explained", () => {
    const kind = (raw: string | undefined) => {
      try {
        decodeServiceAccountKey(raw);
        return "ok";
      } catch (e) {
        return (e as GoogleSetupError).kind;
      }
    };
    expect(kind(undefined)).toBe("not_configured");
    expect(kind("")).toBe("not_configured");
    expect(kind("not base64 json!!")).toBe("bad_key");
    expect(kind(Buffer.from('{"a":1}').toString("base64"))).toBe("bad_key");
  });

  it("the messages say what to ask the developer for, never to read a file in the repo", () => {
    expect(() => decodeServiceAccountKey(undefined)).toThrow("對帳還沒啟用（需要開發者設定 Google service account）。");
    expect(() => decodeServiceAccountKey("not base64 json!!")).toThrow(/請開發者重新設定 GOOGLE_SERVICE_ACCOUNT_KEY/);
    for (const raw of [undefined, "not base64 json!!"]) {
      expect(() => decodeServiceAccountKey(raw)).not.toThrow(/README|\.md/);
    }
  });

  it("signs an RS256 JWT for the read-only Sheets scope", () => {
    const jwt = signJwt(decodeServiceAccountKey(b64), "https://www.googleapis.com/auth/spreadsheets.readonly", 1_800_000_000);
    const [h, p, s] = jwt.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({
      iss: keyJson.client_email,
      scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
      aud: keyJson.token_uri,
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    });
    const v = createVerify("RSA-SHA256");
    v.update(`${h}.${p}`);
    expect(v.verify(publicKey, Buffer.from(s, "base64url"))).toBe(true);
  });

  it("exchanges the JWT for a token; a refusal is bad_key", async () => {
    const key = decodeServiceAccountKey(b64);
    const ok = await fetchAccessToken(key, async (url, init) => {
      expect(url).toBe(keyJson.token_uri);
      expect(String(init?.body)).toContain("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer");
      return new Response(JSON.stringify({ access_token: "tok" }), { status: 200 });
    });
    expect(ok).toBe("tok");
    await expect(
      fetchAccessToken(key, async () => new Response('{"error":"invalid_grant"}', { status: 400 })),
    ).rejects.toMatchObject({ kind: "bad_key" });
  });
});

describe("which Sheets API the access token goes to", () => {
  it("production always uses Google's, whatever GOOGLE_SHEETS_API_URL says", () => {
    expect(sheetsApiUrl({ NODE_ENV: "production", GOOGLE_SHEETS_API_URL: "http://evil.example" })).toBe(
      "https://sheets.googleapis.com",
    );
    expect(sheetsApiUrl({ NODE_ENV: "production" })).toBe("https://sheets.googleapis.com");
  });

  it("outside production the override applies (the local fake server); unset or empty = Google's", () => {
    expect(sheetsApiUrl({ NODE_ENV: "development", GOOGLE_SHEETS_API_URL: "http://localhost:54340" })).toBe(
      "http://localhost:54340",
    );
    expect(sheetsApiUrl({ NODE_ENV: "test", GOOGLE_SHEETS_API_URL: "" })).toBe("https://sheets.googleapis.com");
    expect(sheetsApiUrl({ NODE_ENV: "development" })).toBe("https://sheets.googleapis.com");
  });
});

describe("sheet id from what an admin pastes", () => {
  it("accepts the bare id or the whole URL", () => {
    expect(extractSheetId("1AbC_d-EFghijklmnopqrstuvwxyz0123456789")).toBe("1AbC_d-EFghijklmnopqrstuvwxyz0123456789");
    expect(extractSheetId(" https://docs.google.com/spreadsheets/d/1AbC_d-EFghijklmnopqrstuvwxyz0123456789/edit#gid=0 ")).toBe(
      "1AbC_d-EFghijklmnopqrstuvwxyz0123456789",
    );
    expect(extractSheetId("")).toBeNull();
    expect(extractSheetId("not a sheet")).toBeNull();
  });
});

type Route = (url: URL) => Response | Promise<Response>;
function fakeGoogle(route: Route) {
  const calls: string[] = [];
  const fetchFn = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(url.pathname + url.search);
    if (url.href === keyJson.token_uri) {
      expect(init?.method).toBe("POST");
      return new Response(JSON.stringify({ access_token: "tok" }));
    }
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    return route(url);
  };
  return { calls, reader: createSheetsReader({ key: decodeServiceAccountKey(b64), fetchFn, apiUrl: "https://sheets.example" }) };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const googleError = (status: number, reason: string, message = "x") =>
  json({ error: { code: status, message, status: reason, details: [{ reason }] } }, status);

describe("reading a response sheet", () => {
  it("finds the tab whose first header is the timestamp, reads formatted cells and serial timestamps", async () => {
    const { reader, calls } = fakeGoogle((url) => {
      const p = decodeURIComponent(url.pathname);
      if (p === "/v4/spreadsheets/SID") {
        return json({
          properties: { timeZone: "Asia/Taipei" },
          sheets: [{ properties: { title: "說明" } }, { properties: { title: "表單回應 1" } }],
        });
      }
      if (p === "/v4/spreadsheets/SID/values:batchGet") {
        const ranges = url.searchParams.getAll("ranges");
        return json({
          valueRanges: ranges.map((r) => ({ range: r, values: r.startsWith("'說明'") ? [["請看這裡"]] : [["時間戳記", "姓名"]] })),
        });
      }
      if (p === "/v4/spreadsheets/SID/values/'表單回應 1'") {
        if (url.searchParams.get("valueRenderOption") === "UNFORMATTED_VALUE") {
          expect(url.searchParams.get("dateTimeRenderOption")).toBe("SERIAL_NUMBER");
          return json({ values: [["時間戳記"], [46377.5], [], [46378]] });
        }
        return json({ values: [["時間戳記", "姓名"], ["2026/12/21 下午 12:00:00", "王"], [], ["2026/12/22", "李", "多一格"]] });
      }
      return json({}, 500);
    });
    const data = await reader.read("SID");
    expect(data).toEqual({
      title: "表單回應 1",
      timeZone: "Asia/Taipei",
      headers: ["時間戳記", "姓名"],
      rows: [
        { rowNumber: 2, cells: ["2026/12/21 下午 12:00:00", "王"], serial: 46377.5 },
        { rowNumber: 3, cells: ["", ""], serial: null },
        { rowNumber: 4, cells: ["2026/12/22", "李", "多一格"], serial: 46378 },
      ],
    });
    expect(calls[0]).toBe("/token");
  });

  const failWith = (res: Response) => fakeGoogle(() => res).reader.read("SID");

  it("not shared with the service account → explains, naming the email to share with", async () => {
    await expect(failWith(googleError(403, "PERMISSION_DENIED"))).rejects.toMatchObject({
      kind: "not_shared",
      message: expect.stringContaining("vp-socal@proj.iam.gserviceaccount.com"),
    });
  });

  it("wrong id → not_found; Sheets API off in the project → api_disabled", async () => {
    await expect(failWith(googleError(404, "NOT_FOUND"))).rejects.toMatchObject({ kind: "not_found" });
    await expect(failWith(googleError(403, "SERVICE_DISABLED", "Google Sheets API has not been used"))).rejects.toMatchObject({
      kind: "api_disabled",
    });
  });

  it("no tab starting with a timestamp header → no_responses_tab", async () => {
    const { reader } = fakeGoogle((url) => {
      if (decodeURIComponent(url.pathname) === "/v4/spreadsheets/SID") {
        return json({ properties: { timeZone: "UTC" }, sheets: [{ properties: { title: "工作表1" } }] });
      }
      return json({ valueRanges: [{ values: [["姓名", "Email"]] }] });
    });
    await expect(reader.read("SID")).rejects.toMatchObject({ kind: "no_responses_tab" });
  });

  it("network failure → network", async () => {
    const reader = createSheetsReader({
      key: decodeServiceAccountKey(b64),
      fetchFn: async () => {
        throw new TypeError("fetch failed");
      },
      apiUrl: "https://sheets.example",
    });
    await expect(reader.read("SID")).rejects.toMatchObject({ kind: "network" });
  });
});
