import { describe, it, expect } from "vitest";
import {
  buildStandings,
  emptyRow,
  placementsByGroupRecord,
  ratio,
  type MatchResult,
  type StandingRow,
} from "../lib/ranking";

/** sets as [a, b] pairs; the winner defaults to whoever won more sets. */
function match(
  teamA: string,
  teamB: string,
  sets: Array<[number, number]>,
  winnerId?: string,
): MatchResult {
  const a = sets.filter(([x, y]) => x > y).length;
  const b = sets.filter(([x, y]) => y > x).length;
  return {
    teamAId: teamA,
    teamBId: teamB,
    sets: sets.map(([scoreA, scoreB]) => ({ scoreA, scoreB })),
    winnerTeamId: winnerId ?? (a >= b ? teamA : teamB),
  };
}

const order = (rows: { teamId: string }[]) => rows.map((r) => r.teamId);
const row = (rows: StandingRow[], id: string) => rows.find((r) => r.teamId === id)!;
const r2 = (id: string, f: Partial<StandingRow>): StandingRow => ({ ...emptyRow(id), ...f });

// Two teams level on wins in a group of four: a beat b narrowly, but b has
// the better set ratio and more total points.
//   a: beat b 2:1, d 2:0; lost to c 0:2 → 2 wins, sets 4:3, points 133
//   b: beat c 2:0, d 2:0; lost to a 1:2 → 2 wins, sets 5:2, points 161
//   c: beat a → 1 win;  d: beat c → 1 win, and d beat c.
const H2H = [
  match("a", "b", [[25, 23], [23, 25], [15, 13]]),
  match("a", "c", [[10, 25], [10, 25]]),
  match("b", "c", [[25, 5], [25, 5]]),
  match("a", "d", [[25, 23], [25, 23]]),
  match("b", "d", [[25, 5], [25, 5]]),
  match("c", "d", [[5, 25], [5, 25]]),
];

describe("ratio: a zero denominator is infinite (D24), not the numerator (v1)", () => {
  it("won / lost", () => {
    expect(ratio(4, 2)).toBe(2);
    expect(ratio(4, 0)).toBe(Infinity);
    expect(ratio(0, 3)).toBe(0);
  });
  it("nothing played yet is 0, not NaN", () => {
    expect(ratio(0, 0)).toBe(0);
  });
});

describe("1. wins first", () => {
  it("a plain round robin", () => {
    const rs = [
      match("a", "b", [[25, 20], [25, 22]]),
      match("a", "c", [[25, 18], [25, 19]]),
      match("a", "d", [[25, 15], [25, 17]]),
      match("b", "c", [[25, 22], [25, 20]]),
      match("b", "d", [[25, 19], [25, 21]]),
      match("c", "d", [[25, 23], [25, 22]]),
    ];
    const s = buildStandings(["d", "c", "b", "a"], rs);
    expect(order(s)).toEqual(["a", "b", "c", "d"]);
    expect(row(s, "a")).toMatchObject({ wins: 3, losses: 0, setsWon: 6, setsLost: 0, pointsWon: 150 });
    expect(row(s, "a").setRatio).toBe(Infinity);
    expect(s.every((r) => r.tie === null)).toBe(true);
  });
});

describe("2. two teams on the same wins: their own match", () => {
  it("head-to-head beats a better set ratio and more total points", () => {
    const s = buildStandings(["a", "b", "c", "d"], H2H);
    expect([row(s, "a").wins, row(s, "b").wins]).toEqual([2, 2]);
    expect(row(s, "b").setRatio).toBeGreaterThan(row(s, "a").setRatio);
    expect(row(s, "b").pointsWon).toBeGreaterThan(row(s, "a").pointsWon);
    // a over b by head-to-head; d over c by head-to-head too.
    expect(order(s)).toEqual(["a", "b", "d", "c"]);
  });

  it("a split double round robin (1-1) falls through to the set ratio", () => {
    const rs = [
      match("a", "b", [[25, 20], [25, 20]]), // a 2:0
      match("b", "a", [[25, 20], [20, 25], [15, 10]]), // b 2:1
    ];
    // a: sets 3:2. b: sets 2:3.
    expect(order(buildStandings(["b", "a"], rs))).toEqual(["a", "b"]);
  });

  it("two separate two-way ties in one group, each by its own match", () => {
    const rs = [
      match("p", "q", [[25, 0], [25, 0]]), // p over q
      match("r", "p", [[25, 0], [25, 0]]), // r over p
      match("p", "s", [[25, 0], [25, 0]]), // p over s
      match("q", "r", [[25, 0], [25, 0]]), // q over r
      match("s", "q", [[25, 0], [25, 0]]), // s over q
      match("r", "s", [[25, 0], [25, 0]]), // r over s
    ];
    // p 2, r 2 (r beat p); q 1, s 1 (s beat q).
    expect(order(buildStandings(["p", "q", "r", "s"], rs))).toEqual(["r", "p", "s", "q"]);
  });
});

describe("3. three or more on the same wins: only their matches with each other", () => {
  it("a cycle (a > b > c > a) is broken by the set ratio among the three", () => {
    const rs = [
      match("a", "b", [[25, 20], [25, 20]]), // a 2:0 b
      match("b", "c", [[25, 20], [20, 25], [15, 10]]), // b 2:1 c
      match("c", "a", [[25, 20], [20, 25], [15, 10]]), // c 2:1 a
      // All three beat d. With these, the overall numbers put c first
      // (c 5:3 in sets like a, and far more points).
      match("a", "d", [[25, 23], [23, 25], [15, 13]]),
      match("b", "d", [[25, 23], [23, 25], [15, 13]]),
      match("c", "d", [[25, 0], [25, 0]]),
    ];
    // Among the three: a 3:2, c 3:3, b 2:3.
    const s = buildStandings(["a", "b", "c", "d"], rs);
    expect(order(s)).toEqual(["a", "c", "b", "d"]);
    expect(s.every((r) => r.tie === null)).toBe(true);
  });

  it("the point ratio among the three when their set ratios are level", () => {
    const rs = [
      match("a", "b", [[25, 10], [25, 10]]),
      match("b", "c", [[25, 20], [25, 20]]),
      match("c", "a", [[25, 23], [25, 23]]),
    ];
    // Sets 2:2 each. Points: a 96:70, c 90:96, b 70:90.
    expect(order(buildStandings(["a", "b", "c"], rs))).toEqual(["a", "c", "b"]);
  });

  it("one separates on the mini-table; the two left are decided by their own match", () => {
    const rs = [
      match("a", "b", [[25, 0], [25, 0]]), // a 2:0 b
      match("b", "c", [[25, 5], [25, 5]]), // b 2:0 c
      match("c", "a", [[25, 11], [25, 11]]), // c 2:0 a
      // Overall, c is better than b: b struggles against d.
      match("a", "d", [[25, 0], [25, 0]]),
      match("b", "d", [[25, 20], [25, 20]]),
      match("c", "d", [[25, 0], [25, 0]]),
    ];
    // Among the three, sets 2:2 each; points a 72:50 (1.44), b 50:60, c 60:72
    // (both 0.833). b beat c.
    const s = buildStandings(["a", "b", "c", "d"], rs);
    expect(row(s, "c").pointsWon / row(s, "c").pointsLost).toBeGreaterThan(
      row(s, "b").pointsWon / row(s, "b").pointsLost,
    );
    expect(order(s)).toEqual(["a", "b", "c", "d"]);
  });

  it("wins among them come before their set ratio (time-limited 1:1 wins)", () => {
    // Six-team group, three teams on 3 wins. Among them: a beat b and c,
    // both 1:1 on points; b beat c 2:0. Mini-table sets: a 2:2 (1.0),
    // b 3:1 (3.0), c 1:3. By set ratio alone b would rank above a, the team
    // that beat it.
    const rs = [
      match("a", "b", [[25, 20], [18, 25]], "a"),
      match("a", "c", [[25, 20], [18, 25]], "a"),
      match("b", "c", [[25, 20], [25, 20]]),
      // Outside the tie: a 1, b 2, c 3 more wins, so all three end on 3.
      match("a", "d", [[25, 0], [25, 0]]),
      match("e", "a", [[25, 0], [25, 0]]),
      match("f", "a", [[25, 0], [25, 0]]),
      match("b", "d", [[25, 0], [25, 0]]),
      match("b", "e", [[25, 0], [25, 0]]),
      match("f", "b", [[25, 0], [25, 0]]),
      match("c", "d", [[25, 0], [25, 0]]),
      match("c", "e", [[25, 0], [25, 0]]),
      match("c", "f", [[25, 0], [25, 0]]),
    ];
    const s = buildStandings(["a", "b", "c", "d", "e", "f"], rs);
    expect([row(s, "a").wins, row(s, "b").wins, row(s, "c").wins]).toEqual([3, 3, 3]);
    expect(order(s).filter((id) => "abc".includes(id))).toEqual(["a", "b", "c"]);
  });

  it("best of three without a time limit: the same order as the set ratio among them", () => {
    // a beat b and c 2:1, b beat c 2:0. Among them a 4:2, b 3:2, c 1:4:
    // wins among them and set ratio agree.
    const rs = [
      match("a", "b", [[25, 20], [20, 25], [15, 10]]),
      match("a", "c", [[25, 20], [20, 25], [15, 10]]),
      match("b", "c", [[25, 20], [25, 20]]),
      match("d", "a", [[25, 0], [25, 0]]),
      match("d", "b", [[25, 0], [25, 0]]),
      match("c", "d", [[25, 0], [25, 0]]),
      match("e", "a", [[25, 0], [25, 0]]),
      match("b", "e", [[25, 0], [25, 0]]),
      match("c", "e", [[25, 0], [25, 0]]),
      match("a", "f", [[25, 0], [25, 0]]),
      match("b", "f", [[25, 0], [25, 0]]),
      match("c", "f", [[25, 0], [25, 0]]),
    ];
    const s = buildStandings(["a", "b", "c", "d", "e", "f"], rs);
    expect([row(s, "a").wins, row(s, "b").wins, row(s, "c").wins]).toEqual([3, 3, 3]);
    expect(order(s).filter((id) => "abc".includes(id))).toEqual(["a", "b", "c"]);
  });

  it("level on everything among themselves and overall: undecided, all three", () => {
    const rs = [
      match("a", "b", [[25, 20], [25, 20]]),
      match("b", "c", [[25, 20], [25, 20]]),
      match("c", "a", [[25, 20], [25, 20]]),
      match("a", "d", [[25, 0], [25, 0]]),
      match("b", "d", [[25, 0], [25, 0]]),
      match("c", "d", [[25, 0], [25, 0]]),
    ];
    const s = buildStandings(["a", "b", "c", "d"], rs);
    expect(s.slice(0, 3).map((r) => r.tie)).toEqual([
      { teamIds: ["a", "b", "c"], decided: false },
      { teamIds: ["a", "b", "c"], decided: false },
      { teamIds: ["a", "b", "c"], decided: false },
    ]);
    expect(s[3]).toMatchObject({ teamId: "d", tie: null });
  });
});

describe("4–5. ratios, with a zero denominator as infinite", () => {
  it("4:0 in sets ranks above 5:1 (v1 counted 4:0 as 4, below 5)", () => {
    const four0 = r2("x", { wins: 2, setsWon: 4, setsLost: 0, setRatio: ratio(4, 0) });
    const five1 = r2("y", { wins: 2, setsWon: 5, setsLost: 1, setRatio: ratio(5, 1) });
    const p = placementsByGroupRecord({ A: [five1], B: [four0] }, [1, 1], 1);
    expect(order(p)).toEqual(["x", "y"]);
  });

  it("the set ratio before the point ratio", () => {
    const hi = r2("hi", { wins: 1, setRatio: 2, pointRatio: 0.9 });
    const lo = r2("lo", { wins: 1, setRatio: 1, pointRatio: 1.5 });
    expect(order(placementsByGroupRecord({ A: [lo], B: [hi] }, [1, 1], 1))).toEqual(["hi", "lo"]);
  });

  it("the point ratio when set ratios are level; total points never matter", () => {
    // "many" played longer matches and scored far more in total.
    const many = r2("many", { wins: 1, setRatio: 1, pointsWon: 200, pointsLost: 190, pointRatio: 200 / 190 });
    const few = r2("few", { wins: 1, setRatio: 1, pointsWon: 100, pointsLost: 80, pointRatio: 100 / 80 });
    expect(order(placementsByGroupRecord({ A: [many], B: [few] }, [1, 1], 1))).toEqual(["few", "many"]);
  });
});

describe("6. still level: the organizer decides, the app records the order", () => {
  // Split double round robin with identical numbers.
  const rs = [
    match("a", "b", [[25, 20], [20, 25]], "a"),
    match("b", "a", [[25, 20], [20, 25]], "b"),
  ];

  it("undecided: both rows carry the same tie", () => {
    const s = buildStandings(["b", "a"], rs);
    expect(s.map((r) => r.tie)).toEqual([
      { teamIds: ["a", "b"], decided: false },
      { teamIds: ["a", "b"], decided: false },
    ]);
  });

  it("the organizer's order for exactly that set of teams applies", () => {
    const s = buildStandings(["a", "b"], rs, { tieOrders: [["b", "a"]] });
    expect(order(s)).toEqual(["b", "a"]);
    expect(s.map((r) => r.tie)).toEqual([
      { teamIds: ["a", "b"], decided: true },
      { teamIds: ["a", "b"], decided: true },
    ]);
  });

  it("an order for a different set of teams (results changed since) doesn't", () => {
    const s = buildStandings(["a", "b"], rs, { tieOrders: [["b", "a", "c"]] });
    expect(s[0].tie?.decided).toBe(false);
  });

  it("nobody has played yet: everyone is level", () => {
    const s = buildStandings(["a", "b", "c"], []);
    expect(s.every((r) => r.tie?.decided === false && r.tie.teamIds.length === 3)).toBe(true);
  });
});

describe("time-limited group matches", () => {
  it("stopped mid-set: the leader wins, the partial set counts", () => {
    const s = buildStandings(["a", "b"], [match("a", "b", [[25, 20], [12, 8]], "a")]);
    expect(row(s, "a")).toMatchObject({ wins: 1, setsWon: 2, setsLost: 0, pointsWon: 37, pointsLost: 28 });
    expect(row(s, "b")).toMatchObject({ losses: 1 });
  });

  it("1:1 in sets with the winner recorded on points counts as that team's win", () => {
    // 2026: 23-21, 16-23 → the second team won on points.
    const s = buildStandings(["a", "b"], [match("a", "b", [[23, 21], [16, 23]], "b")]);
    expect(row(s, "b").wins).toBe(1);
    expect(row(s, "a")).toMatchObject({ wins: 0, setsWon: 1, setsLost: 1 });
    expect(order(s)).toEqual(["b", "a"]);
  });
});

describe("cross-group comparison: no head-to-head", () => {
  it("each rank across groups by wins, then set ratio, then point ratio", () => {
    const r = (id: string, wins: number, setRatio: number, pointRatio = 1) => r2(id, { wins, setRatio, pointRatio });
    const byGroup: Record<string, StandingRow[]> = {
      A: [r("a1", 3, 6), r("a2", 2, 2), r("a3", 1, 0.8), r("a4", 0, 0.2)],
      B: [r("b1", 3, 6), r("b2", 2, 2), r("b3", 1, 1.2), r("b4", 0, 0.1)],
      C: [r("c1", 3, 6), r("c2", 2, 2), r("c3", 1, 1.0), r("c4", 0, 0.3, 1.1)],
      D: [r("d1", 3, 6), r("d2", 2, 2), r("d3", 2, 0.5), r("d4", 0, 0.3, 0.9)],
    };
    const p = placementsByGroupRecord(byGroup, [3, 4], 9);
    expect(p.map((x) => [x.place, x.teamId])).toEqual([
      [9, "d3"], [10, "b3"], [11, "c3"], [12, "a3"],
      [13, "c4"], [14, "d4"], [15, "a4"], [16, "b4"],
    ]);
    // A #3 with more wins doesn't jump into the #2 band.
    expect(p.find((x) => x.teamId === "d3")).toMatchObject({ group: "D", rank: 3 });
  });

  it("head-to-head is skipped even when the teams did meet", () => {
    // Same two rows; the results say y beat x, but across groups that
    // isn't a criterion (D24), so the set ratio decides.
    const x = r2("x", { wins: 1, setRatio: 2 });
    const y = r2("y", { wins: 1, setRatio: 1 });
    expect(order(placementsByGroupRecord({ A: [y], B: [x] }, [1, 1], 1))).toEqual(["x", "y"]);
  });

  it("level on everything across groups: the organizer decides that set too", () => {
    const same = (id: string) => r2(id, { wins: 1, setRatio: 1, pointRatio: 1 });
    const p = placementsByGroupRecord({ A: [same("a2")], B: [same("b2")] }, [1, 1], 5);
    expect(p.map((x) => x.tie)).toEqual([
      { teamIds: ["a2", "b2"], decided: false },
      { teamIds: ["a2", "b2"], decided: false },
    ]);
    const q = placementsByGroupRecord({ A: [same("a2")], B: [same("b2")] }, [1, 1], 5, {
      tieOrders: [["b2", "a2"]],
    });
    expect(q.map((x) => [x.place, x.teamId, x.tie?.decided])).toEqual([[5, "b2", true], [6, "a2", true]]);
  });

  it("a group short of that rank is skipped, not a crash", () => {
    const p = placementsByGroupRecord({ A: [r2("a1", { wins: 1 })], B: [] }, [1, 1], 1);
    expect(p).toEqual([{ place: 1, teamId: "a1", group: "A", rank: 1, tie: null }]);
  });
});

describe("rule v1: format-version-1 archives rank as they did that year (D5)", () => {
  it("wins, then total points scored — no head-to-head", () => {
    // The same results D24 ranks a, b (head-to-head) rank b, a under v1.
    const s = buildStandings(["a", "b", "c", "d"], H2H, { rule: "v1" });
    expect(order(s).slice(0, 2)).toEqual(["b", "a"]);
    expect(s.every((r) => r.tie === null)).toBe(true);
  });

  it("v1 falls back to the team id, never to an organizer's decision", () => {
    expect(order(buildStandings(["b", "a"], [], { rule: "v1", tieOrders: [["b", "a"]] }))).toEqual(["a", "b"]);
  });
});
