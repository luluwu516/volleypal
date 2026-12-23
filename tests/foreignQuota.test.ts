import { describe, it, expect } from "vitest";
import { confirmBlockedByForeignQuota, teamConfirmForeignIssue } from "../lib/foreignQuota";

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

describe("confirming a whole team against the foreign quota (D8, team mode)", () => {
  it("tournament scope: this team's foreigners plus those on already-confirmed teams", () => {
    expect(teamConfirmForeignIssue("tournament", 5, { teamForeign: 2, confirmedForeign: 3 })).toBeNull();
    expect(teamConfirmForeignIssue("tournament", 5, { teamForeign: 3, confirmedForeign: 3 })).toBe(
      "確認後全賽事非台灣人會有 6 人，超過上限 5 人",
    );
  });

  it("team scope: only this team's roster counts", () => {
    expect(teamConfirmForeignIssue("team", 2, { teamForeign: 2, confirmedForeign: 40 })).toBeNull();
    expect(teamConfirmForeignIssue("team", 2, { teamForeign: 3, confirmedForeign: 0 })).toBe(
      "這隊非台灣人 3 人，超過每隊上限 2 人",
    );
  });

  it("a team with no foreigners never trips the tournament cap, even when it's already full", () => {
    expect(teamConfirmForeignIssue("tournament", 5, { teamForeign: 0, confirmedForeign: 9 })).toBeNull();
  });

  it("no quota: never", () => {
    expect(teamConfirmForeignIssue("none", 0, { teamForeign: 12, confirmedForeign: 99 })).toBeNull();
  });
});
