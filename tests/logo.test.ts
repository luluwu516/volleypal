import { describe, expect, it } from "vitest";
import { MAX_LOGO_BYTES, checkLogo, logoDataUrl, sniffImage } from "@/lib/logo";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]);
const WEBP = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);
const text = (s: string) => new TextEncoder().encode(s);
const SVG = text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

function padded(head: Uint8Array, size: number) {
  const out = new Uint8Array(size);
  out.set(head);
  return out;
}

describe("sniffImage: the file's own bytes decide, never its name or claimed type", () => {
  it("recognises PNG, JPEG and WebP", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(JPEG)).toBe("image/jpeg");
    expect(sniffImage(WEBP)).toBe("image/webp");
  });

  it("rejects SVG (it can carry script), even with a leading BOM or XML header", () => {
    expect(sniffImage(SVG)).toBeNull();
    expect(sniffImage(text('\uFEFF<?xml version="1.0"?><svg/>'))).toBeNull();
  });

  it("rejects other formats and lookalikes", () => {
    expect(sniffImage(text("GIF89a......"))).toBeNull();
    // RIFF but not WebP (a WAV file).
    expect(sniffImage(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]))).toBeNull();
    // Truncated PNG signature.
    expect(sniffImage(PNG.slice(0, 4))).toBeNull();
    expect(sniffImage(new Uint8Array())).toBeNull();
  });
});

describe("checkLogo", () => {
  it("accepts up to 200 KB", () => {
    expect(MAX_LOGO_BYTES).toBe(200 * 1024);
    expect(checkLogo(padded(PNG, MAX_LOGO_BYTES))).toEqual({ ok: true, mime: "image/png" });
  });

  it("rejects one byte over, saying how big it is", () => {
    const r = checkLogo(padded(PNG, MAX_LOGO_BYTES + 1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("200KB");
  });

  it("rejects an empty file and anything that isn't PNG / JPG / WebP", () => {
    expect(checkLogo(new Uint8Array()).ok).toBe(false);
    const svg = checkLogo(SVG);
    expect(svg.ok).toBe(false);
    if (!svg.ok) expect(svg.error).toContain("PNG");
  });
});

describe("logoDataUrl (archive: the logo inside a backup file)", () => {
  const b64 = Buffer.from(PNG).toString("base64");

  it("builds a data: URL for a valid logo row", () => {
    expect(logoDataUrl({ mime: "image/png", data: b64 })).toBe(`data:image/png;base64,${b64}`);
  });

  it("is null for anything a hand-edited file could slip in", () => {
    expect(logoDataUrl(null)).toBeNull();
    expect(logoDataUrl({ mime: "image/svg+xml", data: b64 })).toBeNull();
    // Content that isn't what the mime claims.
    expect(logoDataUrl({ mime: "image/png", data: Buffer.from(SVG).toString("base64") })).toBeNull();
    expect(logoDataUrl({ mime: "image/png", data: "not base64!" })).toBeNull();
    expect(logoDataUrl({ mime: "image/png", data: 42 })).toBeNull();
  });
});
