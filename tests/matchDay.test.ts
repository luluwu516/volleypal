import { describe, expect, it } from "vitest";
import { isMatchDay } from "@/lib/matchDay";

const TZ = "America/Los_Angeles";

describe("isMatchDay", () => {
  it("is false when no match day is set", () => {
    expect(isMatchDay(null, new Date("2027-05-15T18:00:00Z"), TZ)).toBe(false);
    expect(isMatchDay("", new Date("2027-05-15T18:00:00Z"), TZ)).toBe(false);
  });

  it("follows the local calendar day, not UTC", () => {
    // 00:00 and 23:59 Pacific on 15 May (PDT, UTC-7).
    expect(isMatchDay("2027-05-15", new Date("2027-05-15T07:00:00Z"), TZ)).toBe(true);
    expect(isMatchDay("2027-05-15", new Date("2027-05-16T06:59:00Z"), TZ)).toBe(true);
    // A minute either side.
    expect(isMatchDay("2027-05-15", new Date("2027-05-15T06:59:00Z"), TZ)).toBe(false);
    expect(isMatchDay("2027-05-15", new Date("2027-05-16T07:00:00Z"), TZ)).toBe(false);
  });
});
