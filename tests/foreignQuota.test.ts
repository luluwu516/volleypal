import { describe, it, expect } from "vitest";
import { teamConfirmForeignIssue } from "../lib/foreignQuota";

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
