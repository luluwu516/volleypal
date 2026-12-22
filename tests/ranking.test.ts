import { describe, it, expect } from "vitest";
import {
  buildStandings,
  compareStandings,
  topNTeamIds,
  MatchResult,
  emptyRow,
  placementsByGroupRecord,
  type StandingRow,
} from "../lib/ranking";

function match(
  teamA: string,
  teamB: string,
  sets: Array<[number, number]>,
  winnerId: string,
  forfeit = false,
): MatchResult {
  return {
    teamAId: teamA,
    teamBId: teamB,
    sets: sets.map(([scoreA, scoreB]) => ({ scoreA, scoreB })),
    winnerTeamId: winnerId,
    forfeit,
  };
}

describe("buildStandings — basic 4-team round robin", () => {
  // a beats b, c, d (3-0); b beats c, d; c beats d
  const teams = ["a", "b", "c", "d"];
  const results: MatchResult[] = [
    match("a", "b", [[25, 20], [25, 22]], "a"),
    match("a", "c", [[25, 18], [25, 19]], "a"),
    match("a", "d", [[25, 15], [25, 17]], "a"),
    match("b", "c", [[25, 22], [25, 20]], "b"),
    match("b", "d", [[25, 19], [25, 21]], "b"),
    match("c", "d", [[25, 23], [25, 22]], "c"),
  ];

  it("ranks correctly with no ties", () => {
    const standings = buildStandings(teams, results);
    expect(standings.map((s) => s.teamId)).toEqual(["a", "b", "c", "d"]);
    expect(standings[0].wins).toBe(3);
    expect(standings[3].wins).toBe(0);
  });

  it("points field equals total points scored", () => {
    const standings = buildStandings(teams, results);
    const aRow = standings.find((s) => s.teamId === "a")!;
    // a: 25+25 (vs b) + 25+25 (vs c) + 25+25 (vs d) = 150
    expect(aRow.points).toBe(150);
    expect(aRow.points).toBe(aRow.pointsWon);
  });
});

describe("tiebreak — points then set ratio then point ratio", () => {
  it("falls through to point ratio when wins, points and set ratio all tie", () => {
    const ts = ["a", "b", "c", "d"];
    const rs: MatchResult[] = [
      match("a", "c", [[25, 20], [25, 20]], "a"),
      match("b", "c", [[25, 20], [22, 25], [25, 23]], "b"),
      match("a", "d", [[20, 25], [22, 25]], "d"),
      match("b", "d", [[20, 25], [22, 25]], "d"),
      match("a", "b", [[25, 20], [25, 22]], "a"),
      match("c", "d", [[25, 20], [25, 22]], "c"),
    ];
    const standings = buildStandings(ts, rs);
    const a = standings.find((s) => s.teamId === "a")!;
    const d = standings.find((s) => s.teamId === "d")!;
    // a and d are deadlocked on every earlier key — same wins, same total
    // points scored, same set ratio — so only point ratio separates them.
    expect([a.wins, a.points, a.setRatio]).toEqual([d.wins, d.points, d.setRatio]);
    expect(a.pointRatio).toBeGreaterThan(d.pointRatio);
    expect(standings.map((s) => s.teamId)).toEqual(["a", "d", "c", "b"]);
  });
});

describe("compareStandings", () => {
  it("ranks more wins first", () => {
    const a = { ...emptyRow("a"), wins: 3, points: 6 };
    const b = { ...emptyRow("b"), wins: 2, points: 5 };
    expect(compareStandings(a, b)).toBeLessThan(0);
  });
  it("when wins equal, more points first", () => {
    const a = { ...emptyRow("a"), wins: 2, points: 4 };
    const b = { ...emptyRow("b"), wins: 2, points: 5 };
    expect(compareStandings(a, b)).toBeGreaterThan(0);
  });
  it("when wins+points equal, higher set ratio first", () => {
    const a = { ...emptyRow("a"), wins: 2, points: 5, setRatio: 2.0 };
    const b = { ...emptyRow("b"), wins: 2, points: 5, setRatio: 1.5 };
    expect(compareStandings(a, b)).toBeLessThan(0);
  });
  it("falls back to point ratio", () => {
    const a = {
      ...emptyRow("a"),
      wins: 2,
      points: 5,
      setRatio: 1.5,
      pointRatio: 1.1,
    };
    const b = {
      ...emptyRow("b"),
      wins: 2,
      points: 5,
      setRatio: 1.5,
      pointRatio: 1.3,
    };
    expect(compareStandings(a, b)).toBeGreaterThan(0);
  });
});

describe("forfeit", () => {
  it("flags forfeit on losing side; points still reflect actual scores", () => {
    const results = [match("a", "b", [[25, 0], [25, 0]], "a", true)];
    const standings = buildStandings(["a", "b"], results);
    const aRow = standings.find((s) => s.teamId === "a")!;
    const bRow = standings.find((s) => s.teamId === "b")!;
    expect(aRow.points).toBe(50); // total scored
    expect(bRow.points).toBe(0);
    expect(bRow.forfeitLosses).toBe(1);
    expect(aRow.wins).toBe(1);
    expect(bRow.losses).toBe(1);
  });
});

describe("topNTeamIds", () => {
  it("returns the top N teams by ranking order", () => {
    const standings = [
      { ...emptyRow("x"), wins: 3 },
      { ...emptyRow("y"), wins: 2 },
      { ...emptyRow("z"), wins: 1 },
    ];
    expect(topNTeamIds(standings, 2)).toEqual(["x", "y"]);
  });
});

describe("time-limited (partial) sets", () => {
  it("counts a 1-set match where time ran out", () => {
    const results = [match("a", "b", [[21, 18]], "a")];
    const standings = buildStandings(["a", "b"], results);
    const aRow = standings.find((s) => s.teamId === "a")!;
    expect(aRow.wins).toBe(1);
    expect(aRow.setsWon).toBe(1);
    expect(aRow.pointsWon).toBe(21);
    expect(aRow.pointsLost).toBe(18);
  });
});

describe("placementsByGroupRecord: unplayed tiers and ranks below bronze", () => {
  const row = (teamId: string, wins: number, points = 0): StandingRow => ({ ...emptyRow(teamId), wins, points });

  it("ranks each group's same-place teams against each other, band by band", () => {
    // 4 groups of 4; ranks 3-4 → places 9-16 (two ranks × four groups).
    const byGroup: Record<string, StandingRow[]> = {
      A: [row("a1", 3), row("a2", 2), row("a3", 1, 40), row("a4", 0, 30)],
      B: [row("b1", 3), row("b2", 2), row("b3", 1, 50), row("b4", 0, 20)],
      C: [row("c1", 3), row("c2", 2), row("c3", 1, 45), row("c4", 0, 35)],
      D: [row("d1", 3), row("d2", 2), row("d3", 2, 10), row("d4", 0, 25)],
    };
    const p = placementsByGroupRecord(byGroup, [3, 4], 9);
    expect(p.map((x) => [x.place, x.teamId])).toEqual([
      [9, "d3"], [10, "b3"], [11, "c3"], [12, "a3"],
      [13, "c4"], [14, "a4"], [15, "d4"], [16, "b4"],
    ]);
    // A #3 with more wins can't jump into the #2 band: bands stay in rank order.
    expect(p.find((x) => x.teamId === "d3")).toMatchObject({ group: "D", rank: 3 });
  });

  it("two groups, one rank", () => {
    const p = placementsByGroupRecord(
      { A: [row("a1", 2), row("a2", 0, 10)], B: [row("b1", 2), row("b2", 0, 30)] },
      [2, 2],
      3,
    );
    expect(p.map((x) => [x.place, x.teamId])).toEqual([[3, "b2"], [4, "a2"]]);
  });

  it("a group short of that rank is skipped, not a crash", () => {
    const p = placementsByGroupRecord({ A: [row("a1", 1)], B: [] }, [1, 1], 1);
    expect(p).toEqual([{ place: 1, teamId: "a1", group: "A", rank: 1 }]);
  });
});
