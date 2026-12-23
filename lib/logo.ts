/**
 * The cup's logo (D25): what's accepted and how it's recognised.
 *
 * The type comes from the file's first bytes, never from its name or the
 * Content-Type the browser sends: a renamed SVG is still an SVG. SVG is
 * refused outright because it can carry script. PNG, JPEG and WebP can't.
 *
 * Shared by the upload route (server) and the archive viewer (browser), so
 * nothing here touches Node-only APIs.
 */

export const MAX_LOGO_BYTES = 200 * 1024;

export const LOGO_MIMES = ["image/png", "image/jpeg", "image/webp"] as const;
export type LogoMime = (typeof LOGO_MIMES)[number];

const starts = (b: Uint8Array, sig: number[], at = 0) =>
  b.length >= at + sig.length && sig.every((x, i) => b[at + i] === x);

export function sniffImage(b: Uint8Array): LogoMime | null {
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  // "RIFF" <size> "WEBP"
  if (starts(b, [0x52, 0x49, 0x46, 0x46]) && starts(b, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

export type LogoCheck = { ok: true; mime: LogoMime } | { ok: false; error: string };

export function checkLogo(b: Uint8Array): LogoCheck {
  if (b.length === 0) return { ok: false, error: "檔案是空的" };
  if (b.length > MAX_LOGO_BYTES) {
    return {
      ok: false,
      error: `檔案 ${Math.ceil(b.length / 1024)}KB，超過 200KB 上限。請先縮小圖片再上傳。`,
    };
  }
  const mime = sniffImage(b);
  if (!mime) return { ok: false, error: "只接受 PNG、JPG、WebP 圖檔（不接受 SVG）" };
  return { ok: true, mime };
}

/** Bytes as base64, the form stored in tournament_logos.data. */
export function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) {
    s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function fromBase64(s: string): Uint8Array | null {
  try {
    const bin = atob(s);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * A logo row from a backup file as a data: URL for <img>, or null if it
 * isn't a logo this app would have accepted (a hand-edited file). data: is
 * already allowed by the CSP's img-src.
 */
export function logoDataUrl(row: unknown): string | null {
  if (!row || typeof row !== "object") return null;
  const { mime, data } = row as { mime?: unknown; data?: unknown };
  if (typeof data !== "string" || typeof mime !== "string") return null;
  if (!(LOGO_MIMES as readonly string[]).includes(mime)) return null;
  const bytes = fromBase64(data);
  if (!bytes) return null;
  const check = checkLogo(bytes);
  if (!check.ok || check.mime !== mime) return null;
  return `data:${mime};base64,${data}`;
}
