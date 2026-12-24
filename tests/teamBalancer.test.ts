import { describe, it, expect } from "vitest";
import {
  allocateTeams,
  buildTeams,
  imbalance,
  teamNote,
  TeamBuildError,
  type BuiltTeam,
  type Player,
} from "../lib/teamBalancer";
import { CLASSIFIERS, GROUPING_STRATEGIES, strategyParts } from "../lib/classifiers";
import { teamCountOptions } from "../lib/tournamentFormat";
import type { BloodType, GroupingStrategy, MbtiTypeCode } from "../lib/db/types";

/** Deterministic RNG so every run builds the same teams. */
function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (x * 1664525 + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

const MBTIS: MbtiTypeCode[] = ["INFP", "ENTJ", "ISTJ", "ESFP", "ENFJ", "INTP", "ESTJ", "ISFP"];
// Uneven on purpose (D23: AB is the classic "too few for a team" category).
const BLOOD: BloodType[] = ["O", "O", "O", "A", "A", "A", "B", "B", "AB"];

function makePlayer(i: number, o: Partial<Player> = {}): Player {
  const year = 1980 + (i % 23);
  const month = ((i * 5) % 12) + 1;
  const dayOfMonth = ((i * 7) % 27) + 1;
  return {
    id: `p${i}`,
    name: `P${i}`,
    birthday: new Date(`${year}-${String(month).padStart(2, "0")}-${String(dayOfMonth).padStart(2, "0")}T12:00:00`),
    gender: i % 3 === 0 ? "female" : "male",
    position: (["setter", "outside", "middle", "opposite", "libero", "any"] as const)[i % 6],
    skill: ((i * 7) % 10) + 1,
    mbti: MBTIS[i % MBTIS.length],
    bloodType: BLOOD[i % BLOOD.length],
    isTaiwanese: true,
    ...o,
  };
}

interface RosterOpts {
  missing?: boolean;
  foreign?: boolean;
}
/** ~8 per team plus a remainder, so sizes can't all be equal. */
function roster(teamCount: number, opts: RosterOpts = {}): Player[] {
  const n = teamCount * 8 + 3;
  return Array.from({ length: n }, (_, i) => {
    const o: Partial<Player> = {};
    if (opts.missing && i % 9 === 4) {
      o.birthday = null;
      o.mbti = undefined;
      o.bloodType = undefined;
    }
    if (opts.foreign && i % 6 === 1) o.isTaiwanese = false;
    return makePlayer(i, o);
  });
}

const mean = (ps: Player[]) => ps.reduce((s, p) => s + p.skill, 0) / ps.length;
const foreignIn = (t: BuiltTeam) => t.members.filter((p) => p.isTaiwanese === false).length;
/** "水局隊含 2 位火局、1 位未填生日" → 1 */
const fillsNoted = (note: string | null) =>
  [...(note ?? "").matchAll(/(\d+) 位(未填|無法判斷)/g)].reduce((s, m) => s + Number(m[1]), 0);

const TEAM_COUNTS = [...new Set([...teamCountOptions(2), ...teamCountOptions(4)])].sort((a, b) => a - b);

describe("allocateTeams: largest remainder (D15)", () => {
  it("D15's own example: 100 players, 10 teams, 32/28/22/18 → 3/3/2/2", () => {
    expect(allocateTeams([32, 28, 22, 18], 10)).toEqual([3, 3, 2, 2]);
  });
  it("a category too small for a team gets none (D23: AB)", () => {
    expect(allocateTeams([30, 2], 4)).toEqual([4, 0]);
  });
  it("always sums to the team count, never more teams than people", () => {
    for (let t = 2; t <= 16; t++) {
      for (const counts of [[5, 5, 5, 5], [40, 1, 1, 1], [9, 0, 3, 20], [1, 1, 1, 50]]) {
        const a = allocateTeams(counts, t);
        expect(a.reduce((s, x) => s + x, 0)).toBe(t);
        a.forEach((k, i) => expect(k).toBeLessThanOrEqual(counts[i]));
      }
    }
  });

  // Fewer classified players than teams (blood type is optional): this once
  // looped forever. The timeout can't interrupt a synchronous loop — a
  // regression hangs the run, and CI's 10-minute job limit is what fails it. Each category gets one team per player; the rest of the
  // teams belong to no category, so the sum is the number of players.
  it.each([
    [[1, 2], 8, [1, 2]],
    [[1, 1, 1, 2], 8, [1, 1, 1, 2]],
    [[0, 0, 3, 0], 4, [0, 0, 3, 0]],
  ])("fewer players than teams: %j over %i → %j", (counts, t, want) => {
    const a = allocateTeams(counts, t);
    expect(a).toEqual(want);
    a.forEach((k, i) => expect(k).toBeLessThanOrEqual(counts[i]));
    expect(a.reduce((s, x) => s + x, 0)).toBe(Math.min(t, counts.reduce((s, c) => s + c, 0)));
  }, 1000);
});

describe("together with few classified players", () => {
  it("64 players, 3 with a blood type, 8 teams: builds, sizes within 2", () => {
    const players = Array.from({ length: 64 }, (_, i) =>
      makePlayer(i, { bloodType: i === 0 ? "A" : i < 3 ? "O" : undefined }),
    );
    const teams = buildTeams("blood_type_together", players, { teamCount: 8, random: rng(3) });
    expect(teams).toHaveLength(8);
    const sizes = teams.map((t) => t.members.length);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(2);
    expect(new Set(teams.flatMap((t) => t.members.map((p) => p.id))).size).toBe(64);
    // One team per classified player (1 A, 2 O); the other five belong to no category.
    expect(teams.map((t) => t.home).sort()).toEqual(["A", "O", "O", null, null, null, null, null]);
    // Notes stay readable: a home-null team of fill-ins only counts them.
    for (const t of teams) {
      const note = teamNote("blood_type_together", t.members);
      expect(note).toMatch(/^((A|O) 型隊)?含 /);
      expect(fillsNoted(note)).toBe(t.members.filter((p) => !p.bloodType).length);
    }
  }, 2000);
});

describe("every strategy × team count × foreign cap × missing data", () => {
  for (const strategy of GROUPING_STRATEGIES) {
    const { classifier, mode } = strategyParts(strategy);
    for (const teamCount of TEAM_COUNTS) {
      for (const foreign of [false, true]) {
        for (const missing of [false, true]) {
          const name = `${strategy} · ${teamCount} 隊 · ${foreign ? "外籍上限" : "無上限"} · ${missing ? "有缺資料" : "資料齊"}`;
          it(name, () => {
            const players = roster(teamCount, { missing, foreign });
            const nForeign = players.filter((p) => p.isTaiwanese === false).length;
            // The tightest cap that can be met.
            const cap = foreign ? Math.ceil(nForeign / teamCount) : null;
            const teams = buildTeams(strategy, players, {
              teamCount,
              maxForeignPerTeam: cap,
              random: rng(teamCount * 31 + (foreign ? 7 : 0) + (missing ? 3 : 0)),
            });

            // Everyone placed exactly once, no empty team.
            expect(teams).toHaveLength(teamCount);
            const ids = teams.flatMap((t) => t.members.map((p) => p.id));
            expect(new Set(ids).size).toBe(players.length);
            expect(ids).toHaveLength(players.length);

            // Sizes: D15 allows 2 for together; the others can always be even.
            const sizes = teams.map((t) => t.members.length);
            expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(mode === "together" ? 2 : 1);

            // Skill. mixed / balanced: every team within 1 of the roster mean.
            // together: a category's teams can only draw on that category's
            // players — a category with one team simply has that category's
            // average — and players added from elsewhere (a category with no
            // team, missing data) pull it toward the roster mean. So a team is
            // held to the range between its category's mean and the roster's.
            const m = mean(players);
            for (const t of teams) {
              const h =
                mode === "together" && classifier && t.home
                  ? mean(players.filter((p) => classifier.classify(p) === t.home))
                  : m;
              const [lo, hi] = [Math.min(h, m), Math.max(h, m)];
              const tm = mean(t.members);
              const off = tm < lo ? lo - tm : tm > hi ? tm - hi : 0;
              expect(off, `team mean ${tm} vs [${lo}, ${hi}]`).toBeLessThanOrEqual(1.0);
            }

            // Foreign cap is hard (D8).
            if (cap !== null) for (const t of teams) expect(foreignIn(t)).toBeLessThanOrEqual(cap);

            if (classifier) {
              // Missing data is marked on the teams it landed in (D23).
              const nMissing = players.filter((p) => classifier.classify(p) === null).length;
              const noted = teams.reduce((s, t) => s + fillsNoted(teamNote(strategy, t.members)), 0);
              expect(noted).toBe(nMissing);
            }

            if (mode === "together" && classifier) {
              // Proportional allocation (D15): homes per category = largest remainder.
              const known = classifier.categories.map(
                (c) => players.filter((p) => classifier.classify(p) === c).length,
              );
              const want = allocateTeams(known, teamCount);
              const got = classifier.categories.map((c) => teams.filter((t) => t.home === c).length);
              expect(got).toEqual(want);
            }
          });
        }
      }
    }
  }
});

describe("together: marking what doesn't fit (D15, D23)", () => {
  it("a team that took players from another category says so", () => {
    // 4 teams, blood types 13 O / 1 AB / 6 A: AB gets no team, so the AB
    // player sits on an O or A team and that team is labelled.
    const players = Array.from({ length: 20 }, (_, i) =>
      makePlayer(i, { bloodType: i < 13 ? "O" : i === 13 ? "AB" : "A" }),
    );
    const teams = buildTeams("blood_type_together", players, { teamCount: 4, random: rng(1) });
    const notes = teams.map((t) => teamNote("blood_type_together", t.members)).filter(Boolean);
    expect(notes.join(" ")).toContain("1 位 AB 型");
    expect(notes.some((n) => /^(O|A) 型隊含/.test(n!))).toBe(true);
  });

  it("missing data reads like D23's example", () => {
    const members = [
      makePlayer(0, { birthday: new Date("2024-03-01T12:00:00") }),
      makePlayer(1, { birthday: new Date("2020-03-01T12:00:00") }),
      makePlayer(2, { birthday: null }),
    ];
    expect(teamNote("chinese_zodiac_together", members)).toBe("水局隊含 1 位未填生日");
    expect(teamNote("chinese_zodiac_mixed", members)).toBe("含 1 位未填生日");
    expect(teamNote("balanced", members)).toBeNull();
  });

  it("a birthday the lunar table can't place is noted apart from a missing one", () => {
    const members = [
      makePlayer(0, { birthday: new Date("2024-03-01T12:00:00") }),
      makePlayer(1, { birthday: new Date("2020-03-01T12:00:00") }),
      makePlayer(2, { birthday: null }),
      makePlayer(3, { birthday: new Date("1925-06-01T12:00:00") }),
    ];
    expect(teamNote("chinese_zodiac_together", members)).toBe("水局隊含 1 位未填生日、1 位無法判斷生肖");
    expect(teamNote("chinese_zodiac_mixed", members)).toBe("含 1 位未填生日、1 位無法判斷生肖");
    expect(teamNote("chinese_zodiac_mixed", [...members].reverse())).toBe("含 1 位未填生日、1 位無法判斷生肖");
  });

  it("nothing to say → null", () => {
    const members = [makePlayer(0, { bloodType: "A" }), makePlayer(1, { bloodType: "A" })];
    expect(teamNote("blood_type_together", members)).toBeNull();
  });
});

describe("foreign cap (D8, team scope)", () => {
  it("impossible caps are refused with a clear error, not forced", () => {
    const players = roster(4, { foreign: true }); // 35 players, 6 foreign
    const build = () => buildTeams("balanced", players, { teamCount: 4, maxForeignPerTeam: 1, random: rng(1) });
    expect(build).toThrow(TeamBuildError);
    expect(build).toThrow(/外籍球員有 6 人/);
  });

  it("holds even when the foreign players all share one category", () => {
    const players = Array.from({ length: 32 }, (_, i) =>
      makePlayer(i, { bloodType: i < 8 ? "AB" : "O", isTaiwanese: i >= 8 }),
    );
    for (const s of ["blood_type_together", "blood_type_mixed"] as GroupingStrategy[]) {
      const teams = buildTeams(s, players, { teamCount: 4, maxForeignPerTeam: 2, random: rng(5) });
      for (const t of teams) expect(foreignIn(t)).toBeLessThanOrEqual(2);
    }
  });
});

describe("randomised: regenerating doesn't give the same teams", () => {
  const signature = (teams: BuiltTeam[]) =>
    teams.map((t) => t.members.map((p) => p.id).sort().join(",")).sort().join("|");
  for (const s of ["balanced", "zodiac_together", "blood_type_mixed"] as GroupingStrategy[]) {
    it(s, () => {
      const players = roster(8);
      const a = buildTeams(s, players, { teamCount: 8, random: rng(1) });
      const b = buildTeams(s, players, { teamCount: 8, random: rng(2) });
      const a2 = buildTeams(s, players, { teamCount: 8, random: rng(1) });
      expect(signature(a)).not.toBe(signature(b));
      expect(signature(a)).toBe(signature(a2));
    });
  }
});

describe("refuses rosters too small for the team count", () => {
  it("fewer players than teams", () => {
    expect(() => buildTeams("balanced", roster(4).slice(0, 3), { teamCount: 4 })).toThrow(TeamBuildError);
  });
});

describe("imbalance", () => {
  it("returns 0 for an empty team", () => {
    expect(imbalance([])).toBe(0);
  });

  it("scores a team at the ideal lower than one away from it", () => {
    expect(imbalance([makePlayer(1, { skill: 8 })], 8)).toBeLessThan(imbalance([makePlayer(2, { skill: 2 })], 8));
  });

  it("ranks gender balance above skill balance", () => {
    // Design priority: players notice a lopsided 6M/2F court far more than a
    // small skill gap, so the optimiser must prefer keeping 4/4 even when that
    // costs it a full point of team-average skill.
    const ideal = 5;
    const team = (male: number, skill: number) =>
      Array.from({ length: 8 }, (_, i) =>
        makePlayer(i, { gender: i < male ? "male" : "female", skill, position: "any" }),
      );
    expect(imbalance(team(4, ideal + 1), ideal)).toBeLessThan(imbalance(team(5, ideal), ideal));
    expect(imbalance(team(4, ideal + 2), ideal)).toBeLessThan(imbalance(team(6, ideal), ideal));
  });

  it("does not inflate skill cost for a roster rated high on the scale", () => {
    const low = [makePlayer(1, { skill: 2, gender: "male" }), makePlayer(2, { skill: 4, gender: "female" })];
    const high = [makePlayer(3, { skill: 7, gender: "male" }), makePlayer(4, { skill: 9, gender: "female" })];
    low.forEach((p) => (p.position = "any"));
    high.forEach((p) => (p.position = "any"));
    expect(imbalance(high, 8)).toBeCloseTo(imbalance(low, 3), 10);
  });
});

describe("skill scale", () => {
  it("balances a high-rated roster as evenly as a low-rated one", () => {
    const spread = (teams: BuiltTeam[]) => {
      const means = teams.map((t) => mean(t.members));
      return Math.max(...means) - Math.min(...means);
    };
    const build = (shift: number) =>
      buildTeams(
        "zodiac_mixed",
        Array.from({ length: 64 }, (_, i) => makePlayer(i, { skill: ((i * 7) % 4) + 1 + shift })),
        { teamCount: 8, random: rng(9) },
      );
    expect(spread(build(6))).toBeCloseTo(spread(build(0)), 10);
  });
});

describe("classifier registry is what strategies use", () => {
  it("each classification strategy names a registered classifier", () => {
    for (const s of GROUPING_STRATEGIES) {
      const { classifier } = strategyParts(s);
      if (classifier) expect(CLASSIFIERS[classifier.key]).toBe(classifier);
    }
  });
});
