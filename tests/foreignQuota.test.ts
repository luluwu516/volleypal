import { describe, it, expect } from "vitest";
import { confirmBlockedByForeignQuota } from "../lib/foreignQuota";

describe("confirming one player against the foreign quota (D8, individual mode)", () => {
  const foreigner = { isTaiwanese: false };
  const local = { isTaiwanese: true };

  it("tournament scope: v1's rule — the cap counts the whole roster", () => {
    expect(confirmBlockedByForeignQuota("tournament", 3, 3, foreigner)).toBe(true);
    expect(confirmBlockedByForeignQuota("tournament", 3, 2, foreigner)).toBe(false);
    expect(confirmBlockedByForeignQuota("tournament", 3, 3, local)).toBe(false);
  });

  it("team scope: never blocks confirmation — team building enforces it", () => {
    expect(confirmBlockedByForeignQuota("team", 1, 40, foreigner)).toBe(false);
  });

  it("no quota: never blocks (the default cap of 0 must not lock foreigners out)", () => {
    expect(confirmBlockedByForeignQuota("none", 0, 0, foreigner)).toBe(false);
  });
});
