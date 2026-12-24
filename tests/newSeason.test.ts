import { describe, expect, it } from "vitest";
import {
  DEFAULT_CLEAR,
  DEFAULT_DISABLE_OTHER_ADMINS,
  DEFAULT_RESET,
  applyClearImplications,
  confirmNameMatches,
  newSeasonIssue,
  normalizeName,
} from "@/lib/newSeason";

const none = { registrations: false, teams: false, matches: false, announcements: false };

describe("applyClearImplications", () => {
  it("leaves the default (clear everything) as is", () => {
    expect(applyClearImplications(DEFAULT_CLEAR).effective).toEqual(DEFAULT_CLEAR);
  });

  it("keeps everything when nothing is chosen", () => {
    const r = applyClearImplications(none);
    expect(r.effective).toEqual(none);
    expect(r.forced).toEqual({ teams: false, matches: false });
  });

  it("clearing registrations clears teams and matches", () => {
    const r = applyClearImplications({ ...none, registrations: true });
    expect(r.effective).toMatchObject({ registrations: true, teams: true, matches: true });
    expect(r.forced).toEqual({ teams: true, matches: true });
  });

  it("clearing teams clears matches but not registrations", () => {
    const r = applyClearImplications({ ...none, teams: true });
    expect(r.effective).toMatchObject({ registrations: false, teams: true, matches: true });
    expect(r.forced).toEqual({ teams: false, matches: true });
  });

  it("matches alone can be cleared, keeping teams", () => {
    const r = applyClearImplications({ ...none, matches: true });
    expect(r.effective).toMatchObject({ teams: false, matches: true });
  });

  it("announcements are independent", () => {
    const r = applyClearImplications({ ...none, announcements: true });
    expect(r.effective).toEqual({ ...none, announcements: true });
  });
});

describe("confirmNameMatches", () => {
  it("accepts the exact name, ignoring outer and repeated spaces", () => {
    expect(confirmNameMatches("  南加 台灣人 排球盃 ", "南加 台灣人  排球盃")).toBe(true);
  });
  it("rejects a different name", () => {
    expect(confirmNameMatches("北加排球盃", "南加排球盃")).toBe(false);
  });
  it("rejects empty input even against an empty name", () => {
    expect(confirmNameMatches("  ", "")).toBe(false);
  });
});

describe("defaults: a new season is the next cup", () => {
  it("resets last cup's venue, links and branding, and disables its admins", () => {
    expect(DEFAULT_RESET).toEqual({ venue: true, links: true, branding: true });
    expect(DEFAULT_DISABLE_OTHER_ADMINS).toBe(true);
  });
});

describe("newSeasonIssue", () => {
  const cur = { name: "2027 北加排球盃", year: 2027 };

  it("accepts another cup in the same year (北加 → 南加 2027)", () => {
    expect(newSeasonIssue({ name: "2027 南加排球盃", year: 2027 }, cur)).toBeNull();
  });

  it("accepts the same cup next year", () => {
    expect(newSeasonIssue({ name: "2027 北加排球盃", year: 2028 }, cur)).toBeNull();
  });

  it("refuses a year before the current one", () => {
    expect(newSeasonIssue({ name: "南加", year: 2026 }, cur)).toMatch(/2027/);
  });

  it("refuses a blank name, spaces only included", () => {
    expect(newSeasonIssue({ name: "   ", year: 2028 }, cur)).toMatch(/名稱/);
  });

  it("refuses the same name and year (that would also defeat the double-submit check)", () => {
    expect(newSeasonIssue({ name: " 2027  北加排球盃 ", year: 2027 }, cur)).toMatch(/相同/);
  });

  it("refuses a year that isn't a whole number (an empty field)", () => {
    expect(newSeasonIssue({ name: "南加", year: Number("") || NaN }, cur)).not.toBeNull();
  });
});

describe("normalizeName", () => {
  it("trims and collapses inner whitespace", () => {
    expect(normalizeName("  南加  排球盃 ")).toBe("南加 排球盃");
  });
});
