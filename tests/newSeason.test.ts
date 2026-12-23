import { describe, expect, it } from "vitest";
import {
  DEFAULT_CLEAR,
  DEFAULT_RESET,
  applyClearImplications,
  confirmNameMatches,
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

describe("DEFAULT_RESET", () => {
  it("keeps every setting by default, the theme color and logo included (D25)", () => {
    expect(DEFAULT_RESET).toEqual({ venue: false, links: false, branding: false });
  });
});
