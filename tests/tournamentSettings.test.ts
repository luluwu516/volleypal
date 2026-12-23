import { describe, expect, it } from "vitest";
import { settingsIssue, type SettingsPairs } from "@/lib/tournamentSettings";

const stored: SettingsPairs = {
  min_team_size: 6,
  max_team_size: 12,
  num_teams: 8,
  num_groups: 2,
  max_active_participants: 80,
  max_non_taiwanese: 10,
  registration_opens_at: "2027-01-10T08:00:00.000Z",
  registration_closes_at: "2027-03-01T08:00:00.000Z",
};

describe("settingsIssue", () => {
  it("team size: min = max is fine, min = max + 1 is not", () => {
    expect(settingsIssue({ min_team_size: 9, max_team_size: 9 }, stored)).toBeNull();
    expect(settingsIssue({ min_team_size: 10, max_team_size: 9 }, stored)).toMatch("下限 10");
  });

  it("team size: one half sent is checked against the stored other half", () => {
    expect(settingsIssue({ min_team_size: 12 }, stored)).toBeNull();
    expect(settingsIssue({ min_team_size: 13 }, stored)).toMatch("上限 12");
    expect(settingsIssue({ max_team_size: 5 }, stored)).toMatch("下限 6");
  });

  it("team count: splits evenly into the groups, or one team off does not", () => {
    expect(settingsIssue({ num_teams: 12, num_groups: 4 }, stored)).toBeNull();
    expect(settingsIssue({ num_teams: 13, num_groups: 4 }, stored)).toMatch("13 隊");
    expect(settingsIssue({ num_teams: 10, num_groups: 2 }, stored)).toBeNull();
    expect(settingsIssue({ num_teams: 11, num_groups: 2 }, stored)).toMatch("11 隊");
  });

  it("team count: only the group count sent uses the stored team count", () => {
    expect(settingsIssue({ num_groups: 4 }, { ...stored, num_teams: 12 })).toBeNull();
    expect(settingsIssue({ num_groups: 4 }, { ...stored, num_teams: 10 })).toMatch("10 隊");
  });

  it("non-Taiwanese cap: equal to the total is fine, one more is not", () => {
    expect(settingsIssue({ max_non_taiwanese: 80 }, stored)).toBeNull();
    expect(settingsIssue({ max_non_taiwanese: 81 }, stored)).toMatch("非台灣");
    expect(settingsIssue({ max_active_participants: 9 }, stored)).toMatch("非台灣");
  });

  it("registration window: closes must be after opens, half sent or cleared", () => {
    expect(settingsIssue({ registration_closes_at: stored.registration_opens_at }, stored)).toMatch(
      "截止",
    );
    expect(settingsIssue({ registration_opens_at: "2027-03-02T08:00:00.000Z" }, stored)).toMatch(
      "截止",
    );
    expect(settingsIssue({ registration_opens_at: null, registration_closes_at: "2000-01-01T00:00:00Z" }, stored)).toBeNull();
  });

  it("stored values that are already off don't block an unrelated save", () => {
    const broken = { ...stored, min_team_size: 20, num_teams: 9 };
    expect(settingsIssue({ max_active_participants: 90 }, broken)).toBeNull();
    expect(settingsIssue({}, broken)).toBeNull();
  });
});
