/**
 * Google service account auth for reading form response sheets (D9).
 *
 * No googleapis dependency: a service account token is one RS256-signed JWT
 * exchanged at the key's token_uri, which Node's crypto does in a few lines.
 * The key arrives as GOOGLE_SERVICE_ACCOUNT_KEY = base64 of the JSON key file
 * Google hands out (one line, so the private key's newlines survive being
 * pasted into Vercel). There is one deployment (D2), so there is one
 * service account: when the next cup takes over, its response sheets are
 * shared with this same account.
 *
 * Server only. Errors are GoogleSetupError with a message an organizer can
 * act on: what's wrong and what to do about it. Organizers have no access to
 * the repo or the deployment, so where only the developer can fix it, the
 * message says what to ask the developer for (see DEVELOPER_KINDS).
 */

import { createSign } from "node:crypto";

export const SHEETS_READONLY_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";

export type GoogleSetupErrorKind =
  | "not_configured"
  | "bad_key"
  | "not_shared"
  | "not_found"
  | "api_disabled"
  | "no_responses_tab"
  | "network"
  | "other";

/** Kinds only the developer can fix (the key, the Cloud project), not the organizer. */
export const DEVELOPER_KINDS: ReadonlySet<GoogleSetupErrorKind> = new Set(["not_configured", "bad_key", "api_disabled"]);

export class GoogleSetupError extends Error {
  constructor(
    public kind: GoogleSetupErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "GoogleSetupError";
  }
}

export interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  token_uri: string;
}

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export function decodeServiceAccountKey(raw: string | undefined): ServiceAccountKey {
  if (!raw || !raw.trim()) {
    throw new GoogleSetupError(
      "not_configured",
      "對帳還沒啟用（需要開發者設定 Google service account）。",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw.trim(), "base64").toString("utf8"));
  } catch {
    parsed = null;
  }
  const k = parsed as Partial<ServiceAccountKey> | null;
  if (!k || typeof k.client_email !== "string" || typeof k.private_key !== "string") {
    throw new GoogleSetupError(
      "bad_key",
      "對帳用的 Google 金鑰設定有誤，請開發者重新設定 GOOGLE_SERVICE_ACCOUNT_KEY（Google 下載的 JSON 金鑰檔整份轉成 base64、一行）。",
    );
  }
  return {
    client_email: k.client_email,
    private_key: k.private_key,
    token_uri: typeof k.token_uri === "string" && k.token_uri ? k.token_uri : DEFAULT_TOKEN_URI,
  };
}

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

export function signJwt(key: ServiceAccountKey, scope: string, nowSec: number): string {
  const head = b64url({ alg: "RS256", typ: "JWT" });
  const claims = b64url({
    iss: key.client_email,
    scope,
    aud: key.token_uri,
    iat: nowSec,
    exp: nowSec + 3600,
  });
  const signer = createSign("RSA-SHA256");
  signer.update(`${head}.${claims}`);
  return `${head}.${claims}.${signer.sign(key.private_key).toString("base64url")}`;
}

export async function fetchAccessToken(
  key: ServiceAccountKey,
  fetchFn: FetchFn,
  nowSec = Math.floor(Date.now() / 1000),
  scope = SHEETS_READONLY_SCOPE,
): Promise<string> {
  let assertion: string;
  try {
    assertion = signJwt(key, scope, nowSec);
  } catch {
    throw new GoogleSetupError("bad_key", "對帳用的 Google 金鑰無法使用，請開發者重新下載金鑰再設定一次。");
  }
  let res: Response;
  try {
    res = await fetchFn(key.token_uri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }).toString(),
    });
  } catch {
    throw new GoogleSetupError("network", "連不上 Google（取得授權時），請稍後再試。");
  }
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (!res.ok || !body.access_token) {
    throw new GoogleSetupError(
      "bad_key",
      `Google 拒絕了對帳用的金鑰（${body.error ?? `HTTP ${res.status}`}）。金鑰可能已被刪除或停用，請開發者在 Google Cloud 建一把新的金鑰再設定一次。`,
    );
  }
  return body.access_token;
}
