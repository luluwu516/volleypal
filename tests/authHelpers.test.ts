import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/auth/safeNext";
import { SESSION_MAX_AGE_SEC, sessionExpired } from "@/lib/auth/session";

describe("safeNext", () => {
  it("follows same-site paths", () => {
    expect(safeNext("/admin/teams")).toBe("/admin/teams");
    expect(safeNext("/admin/score/abc?x=1#top")).toBe("/admin/score/abc?x=1#top");
    expect(safeNext("/")).toBe("/");
  });

  it("falls back to /admin when missing", () => {
    expect(safeNext(null)).toBe("/admin");
    expect(safeNext(undefined)).toBe("/admin");
    expect(safeNext("")).toBe("/admin");
  });

  it("refuses anything that leaves the site", () => {
    for (const evil of [
      "https://evil.example/",
      "//evil.example/",
      "/\\evil.example/",
      "\\\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "javascript:alert(1)",
      "admin",
      " /admin",
    ]) {
      expect(safeNext(evil), JSON.stringify(evil)).toBe("/admin");
    }
  });
});

describe("sessionExpired", () => {
  const now = Date.UTC(2027, 4, 15, 12);
  const day = SESSION_MAX_AGE_SEC * 1000;

  it("is valid for a day after login", () => {
    expect(sessionExpired(now, now)).toBe(false);
    expect(sessionExpired(now - day, now)).toBe(false);
  });

  it("expires just after a day", () => {
    expect(sessionExpired(now - day - 1, now)).toBe(true);
  });

  it("treats a session without a login time as expired", () => {
    expect(sessionExpired(undefined, now)).toBe(true);
  });
});
