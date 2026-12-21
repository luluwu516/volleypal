import { describe, it, expect } from "vitest";
import { sourceLabel, matchLabel, rawMatchLabel, teamOrSource } from "../lib/matchLabels";

describe("display text is generated from the structure (D20)", () => {
  it("names a group_rank source", () => {
    expect(sourceLabel({ type: "group_rank", group: "C", rank: 2 })).toBe("C 組 #2");
  });

  it("names winner / loser sources with their tier", () => {
    expect(sourceLabel({ type: "winner", tier: "gold", round: "semifinal", slot: 1 })).toBe(
      "金級準決賽 1 勝者",
    );
    expect(sourceLabel({ type: "loser", tier: "bronze", round: "semifinal", slot: 2 })).toBe(
      "銅級準決賽 2 敗者",
    );
  });

  it("falls back to TBD for a missing or unrecognised source", () => {
    expect(sourceLabel(null)).toBe("TBD");
    expect(sourceLabel({ type: "nonsense" } as never)).toBe("TBD");
  });

  it("labels group and knockout matches", () => {
    expect(matchLabel({ stage: "group", group_label: "B", tier: null, round: null, slot: 3 })).toBe("預賽 B 組");
    expect(matchLabel({ stage: "knockout", group_label: null, tier: "gold", round: "semifinal", slot: 2 })).toBe(
      "金級準決賽",
    );
    expect(matchLabel({ stage: "knockout", group_label: null, tier: "silver", round: "final", slot: 1 })).toBe(
      "銀級決賽",
    );
    expect(matchLabel({ stage: "knockout", group_label: null, tier: "bronze", round: "third_place", slot: 1 })).toBe(
      "銅級季軍戰",
    );
  });

  it("raw label for the admin scoring screens stays English", () => {
    expect(rawMatchLabel({ stage: "group", group_label: "A", tier: null, round: null, slot: 4 })).toBe("group A");
    expect(rawMatchLabel({ stage: "knockout", group_label: null, tier: "silver", round: "semifinal", slot: 1 })).toBe(
      "silver semifinal 1",
    );
  });

  it("shows the team when known, else where it comes from", () => {
    const teams = [{ id: "t1", name: "火象" }];
    expect(teamOrSource("t1", null, teams)).toBe("火象");
    expect(teamOrSource(null, { type: "group_rank", group: "A", rank: 1 }, teams)).toBe("A 組 #1");
    expect(teamOrSource("gone-team-id", null, teams)).toBe("gone-t");
  });
});
