import { describe, it, expect } from "vitest";
import {
  addMemberIssue,
  confirmIssue,
  rosterActionCheck,
  sameAsExpected,
  teamWaiverProgress,
  teamCardFlags,
  reviewSections,
  confirmedSeedOrder,
  sameTeamSet,
  shuffled,
  scheduleTeamCountIssue,
  type TeamSnapshot,
} from "../lib/teamReview";

const snap = (over: Partial<TeamSnapshot> = {}): TeamSnapshot => ({
  team_id: "t1",
  name: "排球魂",
  captain: "r1",
  confirmed: false,
  members: [
    { id: "r1", is_taiwanese: true },
    { id: "r2", is_taiwanese: true },
    { id: "r3", is_taiwanese: false },
  ],
  confirmed_foreign_elsewhere: 0,
  min: 2,
  max: 4,
  scope: "none",
  max_foreign: 0,
  scheduled: false,
  ...over,
});

describe("what the admin saw vs what's there now (409 on a mismatch)", () => {
  const expected = { confirmed: false, memberIds: ["r3", "r1", "r2"], name: "排球魂", captainId: "r1" };

  it("same team, members in any order → matches", () => {
    expect(sameAsExpected(snap(), expected)).toBe(true);
  });

  it("another phone confirmed it, renamed it, changed the roster or the captain → stale", () => {
    expect(sameAsExpected(snap({ confirmed: true }), expected)).toBe(false);
    expect(sameAsExpected(snap({ name: "排球魂2" }), expected)).toBe(false);
    expect(sameAsExpected(snap({ captain: "r2" }), expected)).toBe(false);
    expect(
      sameAsExpected(snap({ members: [{ id: "r1", is_taiwanese: true }, { id: "r2", is_taiwanese: true }] }), expected),
    ).toBe(false);
    expect(
      sameAsExpected(
        snap({ members: [...snap().members, { id: "r4", is_taiwanese: true }] }),
        expected,
      ),
    ).toBe(false);
  });
});

describe("confirming a team (D7): size bounds and the foreign quota (D8)", () => {
  it("in bounds, no quota → ok", () => {
    expect(confirmIssue(snap())).toBeNull();
  });

  it("too few or too many members → refused with the count", () => {
    expect(confirmIssue(snap({ min: 4 }))).toBe("名單 3 人，少於下限 4 人");
    expect(confirmIssue(snap({ max: 2 }))).toBe("名單 3 人，超過上限 2 人");
  });

  it("team scope: this team's foreigners against the per-team cap", () => {
    expect(confirmIssue(snap({ scope: "team", max_foreign: 1 }))).toBeNull();
    expect(confirmIssue(snap({ scope: "team", max_foreign: 0 }))).toBe(
      "這隊非台灣人 1 人，超過每隊上限 0 人",
    );
  });

  it("tournament scope: plus the foreigners on teams already confirmed", () => {
    expect(confirmIssue(snap({ scope: "tournament", max_foreign: 3, confirmed_foreign_elsewhere: 2 }))).toBeNull();
    expect(confirmIssue(snap({ scope: "tournament", max_foreign: 3, confirmed_foreign_elsewhere: 3 }))).toBe(
      "確認後全賽事非台灣人會有 4 人，超過上限 3 人",
    );
  });

  it("both problems at once → both reasons", () => {
    expect(confirmIssue(snap({ min: 4, scope: "team", max_foreign: 0 }))).toBe(
      "名單 3 人，少於下限 4 人；這隊非台灣人 1 人，超過每隊上限 0 人",
    );
  });
});

describe("adding a member: never past the upper bound", () => {
  it("room left → ok; at the cap → refused", () => {
    expect(addMemberIssue(snap())).toBeNull(); // 3 → 4, max 4
    expect(addMemberIssue(snap({ max: 3 }))).toBe("隊伍已有 3 人，達到上限 3 人，不能再新增");
  });
});

describe("rosterActionCheck: each action's refusal, or stale", () => {
  it("confirm / unconfirm only from the other state (a second phone already did it → stale)", () => {
    expect(rosterActionCheck({ action: "confirm" }, snap({ confirmed: true }))).toEqual({ kind: "stale" });
    expect(rosterActionCheck({ action: "unconfirm" }, snap())).toEqual({ kind: "stale" });
    expect(rosterActionCheck({ action: "confirm" }, snap())).toBeNull();
    expect(rosterActionCheck({ action: "unconfirm" }, snap({ confirmed: true }))).toBeNull();
  });

  it("confirm carries the size / quota reason", () => {
    expect(rosterActionCheck({ action: "confirm" }, snap({ min: 5 }))).toEqual({
      kind: "refused",
      message: "名單 3 人，少於下限 5 人",
    });
  });

  it("a team in the schedule can't be unconfirmed or withdrawn", () => {
    const s = snap({ confirmed: true, scheduled: true });
    expect(rosterActionCheck({ action: "unconfirm" }, s)?.kind).toBe("refused");
    expect(rosterActionCheck({ action: "withdraw" }, s)?.kind).toBe("refused");
    expect(rosterActionCheck({ action: "withdraw" }, snap())).toBeNull();
  });

  it("removing: below the lower bound is allowed; the captain is not (change captain first)", () => {
    expect(rosterActionCheck({ action: "remove_member", registration_id: "r3" }, snap({ min: 3 }))).toBeNull();
    expect(rosterActionCheck({ action: "remove_member", registration_id: "r1" }, snap())).toEqual({
      kind: "refused",
      message: "要移除的是隊長，請先把隊長換成別人",
    });
    expect(rosterActionCheck({ action: "remove_member", registration_id: "rX" }, snap())).toEqual({
      kind: "stale",
    });
  });

  it("captain must be a member, and someone else than now", () => {
    expect(rosterActionCheck({ action: "set_captain", registration_id: "r2" }, snap())).toBeNull();
    expect(rosterActionCheck({ action: "set_captain", registration_id: "rX" }, snap())).toEqual({
      kind: "stale",
    });
    expect(rosterActionCheck({ action: "set_captain", registration_id: "r1" }, snap())?.kind).toBe("refused");
  });

  it("adding goes through the upper bound only — a foreigner joins a confirmed team even past the quota", () => {
    const m = { name: "新人", email: "n@x.com", phone: null, gender: "male" as const, is_taiwanese: false };
    // Team scope: the team already has 1 foreigner against a cap of 0.
    expect(
      rosterActionCheck({ action: "add_member", member: m }, snap({ confirmed: true, scope: "team", max_foreign: 0 })),
    ).toBeNull();
    // Tournament scope, already full with the confirmed teams' foreigners.
    expect(
      rosterActionCheck(
        { action: "add_member", member: m },
        snap({ confirmed: true, scope: "tournament", max_foreign: 3, confirmed_foreign_elsewhere: 3 }),
      ),
    ).toBeNull();
    expect(rosterActionCheck({ action: "add_member", member: m }, snap({ max: 3 }))?.kind).toBe("refused");
  });

  it("renaming to the same name is refused; anything else passes here (duplicates are checked in SQL)", () => {
    expect(rosterActionCheck({ action: "rename", name: "  排球魂 " }, snap())?.kind).toBe("refused");
    expect(rosterActionCheck({ action: "rename", name: "新隊名" }, snap())).toBeNull();
  });
});

describe("waiver progress per team (D7: remind only)", () => {
  it("counts signed members and lists who hasn't", () => {
    expect(teamWaiverProgress(["r1", "r2", "r3"], new Set(["r2"]))).toEqual({
      signed: 1,
      total: 3,
      unsigned: ["r1", "r3"],
    });
    expect(teamWaiverProgress([], new Set())).toEqual({ signed: 0, total: 0, unsigned: [] });
  });
});

describe("card flags", () => {
  const base = { size: 5, min: 4, max: 6, foreign: 1, scope: "none" as const, maxForeign: 0, signed: 5 };

  it("all fine → nothing flagged", () => {
    expect(teamCardFlags(base)).toEqual({ sizeIssue: null, foreignWarning: null, waiverIncomplete: false });
  });

  it("below min after a removal → amber size issue; unsigned waivers → incomplete", () => {
    expect(teamCardFlags({ ...base, size: 3, signed: 2 })).toEqual({
      sizeIssue: "名單 3 人，少於下限 4 人",
      foreignWarning: null,
      waiverIncomplete: true,
    });
  });

  it("team scope over the cap (e.g. a foreigner added after confirming) → reminder, not a block", () => {
    expect(teamCardFlags({ ...base, scope: "team", maxForeign: 0 }).foreignWarning).toBe(
      "非台灣 1 人，超過每隊上限 0 人",
    );
    expect(teamCardFlags({ ...base, scope: "tournament", maxForeign: 0 }).foreignWarning).toBeNull();
  });
});

const team = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  seed: null as number | null,
  confirmed_at: null as string | null,
  created_at: `2027-01-01T00:00:0${id.length}Z`,
  ...over,
});

describe("review sections: unconfirmed above confirmed", () => {
  it("splits, unconfirmed by arrival, confirmed by seed", () => {
    const teams = [
      team("c2", { confirmed_at: "2027-02-01T00:00:00Z", seed: 2, created_at: "2027-01-01T00:00:01Z" }),
      team("p2", { created_at: "2027-01-03T00:00:00Z" }),
      team("c1", { confirmed_at: "2027-02-02T00:00:00Z", seed: 1, created_at: "2027-01-01T00:00:02Z" }),
      team("p1", { created_at: "2027-01-02T00:00:00Z" }),
    ];
    const { pending, confirmed } = reviewSections(teams);
    expect(pending.map((t) => t.id)).toEqual(["p1", "p2"]);
    expect(confirmed.map((t) => t.id)).toEqual(["c1", "c2"]);
  });
});

describe("seed order for scheduling (team mode has no skill seeds)", () => {
  it("confirmed teams only, by seed; unseeded last by confirmation time", () => {
    const teams = [
      team("a", { confirmed_at: "2027-02-03T00:00:00Z" }),
      team("b", { confirmed_at: "2027-02-01T00:00:00Z", seed: 2 }),
      team("c", { confirmed_at: "2027-02-01T00:00:00Z", seed: 1 }),
      team("d"),
      team("e", { confirmed_at: "2027-02-02T00:00:00Z" }),
    ];
    expect(confirmedSeedOrder(teams).map((t) => t.id)).toEqual(["c", "b", "e", "a"]);
  });

  it("sameTeamSet ignores order", () => {
    expect(sameTeamSet(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameTeamSet(["a", "b"], ["a"])).toBe(false);
    expect(sameTeamSet(["a", "b"], ["a", "a"])).toBe(false);
  });

  it("shuffled is a permutation (drawing lots)", () => {
    let i = 0;
    const seq = [0.9, 0.1, 0.5, 0.3, 0.7];
    const out = shuffled(["a", "b", "c", "d", "e"], () => seq[i++ % seq.length]);
    expect([...out].sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(out).not.toEqual(["a", "b", "c", "d", "e"]);
  });

  it("shuffled can leave every item in place (a fair draw can)", () => {
    // rand → just under 1 picks j = i at every step: nothing moves. The
    // classic slip Math.floor(rand() * i) can never pick i, so it always
    // moves every item (Sattolo's cycle, not a fair shuffle) and fails here.
    expect(shuffled(["a", "b", "c", "d", "e"], () => 0.999)).toEqual(["a", "b", "c", "d", "e"]);
  });
});

describe("how many confirmed teams can be scheduled", () => {
  it("must split into equal groups within 4–16", () => {
    expect(scheduleTeamCountIssue(8, 2)).toBeNull();
    expect(scheduleTeamCountIssue(8, 4)).toBeNull();
    expect(scheduleTeamCountIssue(7, 2)).toBe("已確認 7 隊，無法平均分成 2 組。請再確認或取消確認隊伍，或到賽事設定改分組數");
    expect(scheduleTeamCountIssue(6, 4)).toBe("已確認 6 隊，4 組至少要 8 隊");
    expect(scheduleTeamCountIssue(2, 2)).toBe("已確認 2 隊，2 組至少要 4 隊");
    expect(scheduleTeamCountIssue(18, 2)).toBe("已確認 18 隊，最多只能 16 隊");
  });
});
