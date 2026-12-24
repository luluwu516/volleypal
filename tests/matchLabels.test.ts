import { describe, it, expect } from "vitest";
import {
  sourceLabel,
  matchLabel,
  rawMatchLabel,
  teamOrSource,
  tierLabel,
  describeFormat,
  bracketMatchTitle,
  tiedPlacesLabel,
  byGroupRecordLabel,
  refereeLabel,
  rankDestinations,
  needsManualReferee,
  statusLabel,
} from "../lib/matchLabels";
import { deriveFormat, type Format } from "../lib/tournamentFormat";

function tierOf(f: Format, tier: string) {
  return f.tiers.find((t) => t.tier === tier)!;
}
const ko = (tier: "gold" | "silver" | "bronze", round: "semifinal" | "final" | "third_place", slot = 1) => ({
  stage: "knockout" as const,
  group_label: null,
  tier,
  round,
  slot,
});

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

  it("falls back to 待定 for a missing or unrecognised source", () => {
    expect(sourceLabel(null)).toBe("待定");
    expect(sourceLabel({ type: "nonsense" } as never)).toBe("待定");
  });

  it("labels group and knockout matches", () => {
    expect(matchLabel({ stage: "group", group_label: "B", tier: null, round: null, slot: 3 })).toBe("預賽 B 組");
    expect(matchLabel({ stage: "knockout", group_label: null, tier: "gold", round: "semifinal", slot: 2 })).toBe(
      "金級準決賽",
    );
    expect(matchLabel(ko("gold", "final"))).toBe("金級決賽");
    expect(matchLabel(ko("gold", "third_place"))).toBe("金級季軍戰");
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

describe("v2 labels", () => {
  it("names a tier with its places (D12 wording)", () => {
    const f = deriveFormat({ numTeams: 12, numGroups: 2, groupRounds: 1 });
    expect(f.tiers.map(tierLabel)).toEqual(["金級（1-4 名）", "銀級（5-8 名）", "銅級（9-12 名）"]);
    expect(tierLabel(tierOf(deriveFormat({ numTeams: 6, numGroups: 2, groupRounds: 1 }), "silver"))).toBe(
      "銀級（5-6 名）",
    );
  });

  it("describes groups, tiers, skipped matches and the unplayed tail", () => {
    const d = describeFormat(
      deriveFormat({
        numTeams: 12, numGroups: 4, groupRounds: 1,
        tierOptions: [{ tier: "silver", third_place: false }, { tier: "bronze", play: false }],
      }),
    );
    expect(d).toContain("4 組各 3 隊");
    expect(d).toContain("單循環 12 場");
    expect(d).toContain("金級（1-4 名）");
    expect(d).toContain("銀級（5-8 名，不打 7-8 名戰）");
    expect(d).toContain("9-12 名依預賽成績");
    expect(describeFormat(deriveFormat({ numTeams: 8, numGroups: 2, groupRounds: 1, tierOptions: [{ tier: "gold", third_place: false }] })))
      .toContain("金級（1-4 名，不打季軍戰）");
    expect(describeFormat(deriveFormat({ numTeams: 16, numGroups: 2, groupRounds: 2 })))
      .toContain("13-16 名依預賽成績");
  });
});


describe("place-based wording (D12): every tier above the last has 4 teams", () => {
  it("below gold, finals and third-place matches are named by the places they decide", () => {
    expect(matchLabel(ko("silver", "final"))).toBe("銀級 5-6 名");
    expect(matchLabel(ko("silver", "third_place"))).toBe("銀級 7-8 名");
    expect(matchLabel(ko("bronze", "final"))).toBe("銅級 9-10 名");
    expect(matchLabel(ko("bronze", "third_place"))).toBe("銅級 11-12 名");
    expect(matchLabel(ko("silver", "semifinal", 2))).toBe("銀級準決賽");
  });

  it("bracket titles inside a tier section", () => {
    expect(bracketMatchTitle(ko("gold", "semifinal", 2))).toBe("準決賽 2");
    expect(bracketMatchTitle(ko("gold", "final"))).toBe("決賽");
    expect(bracketMatchTitle(ko("gold", "third_place"))).toBe("季軍戰");
    expect(bracketMatchTitle(ko("bronze", "final"))).toBe("9-10 名");
    expect(bracketMatchTitle(ko("silver", "third_place"))).toBe("7-8 名");
  });

  it("no third-place match → the two semi losers share a place", () => {
    expect(tiedPlacesLabel("gold")).toBe("並列第 3 名");
    expect(tiedPlacesLabel("silver")).toBe("並列第 7 名");
  });

  it("places decided by group record", () => {
    expect(byGroupRecordLabel([9, 12])).toBe("9-12 名依預賽成績");
    expect(byGroupRecordLabel([13, 16])).toBe("13-16 名依預賽成績");
  });
});

describe("referee line", () => {
  const teams = [{ id: "t1", name: "火象" }];
  it("names the team once known", () => {
    expect(refereeLabel({ stage: "knockout", referee_team_id: "t1", referee_from: null }, teams)).toBe("火象");
  });
  it("shows the planned source until it resolves", () => {
    expect(
      refereeLabel(
        { stage: "knockout", referee_team_id: null, referee_from: { type: "loser", tier: "gold", round: "semifinal", slot: 1 } },
        teams,
      ),
    ).toBe("金級準決賽 1 敗者");
  });
  it("no team, no plan → 現場協調", () => {
    expect(refereeLabel({ stage: "knockout", referee_team_id: null, referee_from: null }, teams)).toBe("現場協調");
    expect(refereeLabel({ stage: "group", referee_team_id: null, referee_from: null }, teams)).toBe("現場協調");
  });
});

describe("needsManualReferee: the admin's 需要手動指派 flag", () => {
  const m = (over: Partial<Parameters<typeof needsManualReferee>[0]>) => ({
    stage: "knockout" as const,
    status: "pending",
    referee_team_id: null,
    referee_from: null,
    ...over,
  });
  it("a knockout match still to play with no referee and no plan", () => {
    expect(needsManualReferee(m({}))).toBe(true);
    expect(needsManualReferee(m({ status: "live" }))).toBe(true);
  });
  it("not when a team or a plan is set", () => {
    expect(needsManualReferee(m({ referee_team_id: "t1" }))).toBe(false);
    expect(
      needsManualReferee(m({ referee_from: { type: "loser", tier: "gold", round: "semifinal", slot: 1 } })),
    ).toBe(false);
  });
  it("never for a group match: its referee was planned at generation", () => {
    expect(needsManualReferee(m({ stage: "group" }))).toBe(false);
  });
  it("not once the match is finished or canceled", () => {
    expect(needsManualReferee(m({ status: "finished" }))).toBe(false);
    expect(needsManualReferee(m({ status: "canceled" }))).toBe(false);
  });
});

describe("statusLabel", () => {
  it("player-facing status in Chinese", () => {
    expect(["pending", "live", "finished", "canceled"].map(statusLabel)).toEqual([
      "未開始", "進行中", "已結束", "已取消",
    ]);
  });
});

describe("rankDestinations: where each group rank goes", () => {
  it("4 × 3: one rank per tier", () => {
    expect(rankDestinations(deriveFormat({ numTeams: 12, numGroups: 4, groupRounds: 1 })).map((d) => d.label)).toEqual([
      "金級", "銀級", "銅級",
    ]);
  });
  it("2 × 8 with silver unplayed: two ranks per tier, the tail by record", () => {
    const d = rankDestinations(
      deriveFormat({ numTeams: 16, numGroups: 2, groupRounds: 1, tierOptions: [{ tier: "silver", play: false }] }),
    );
    expect(d.map((x) => x.label)).toEqual(["金級", "金級", "依成績", "依成績", "銅級", "銅級", "依成績", "依成績"]);
    expect(d[2].tier).toBeNull();
  });
});
