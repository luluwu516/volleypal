import { describe, it, expect } from "vitest";
import { matchWinner } from "../lib/matchWinner";

const s = (score_a: number, score_b: number) => ({ score_a, score_b });

describe("matchWinner: sets first, then total points", () => {
  it("2:1 in sets wins even with fewer total points", () => {
    // A: 25+23+13 = 61, B: 10+25+15 = 50 — B won two sets.
    expect(matchWinner([s(25, 10), s(23, 25), s(13, 15)])).toMatchObject({
      setsA: 1,
      setsB: 2,
      winner: "b",
      by: "sets",
    });
  });

  it("sets level (time-limited group match stopped at 1:1) → total points", () => {
    expect(matchWinner([s(25, 20), s(18, 25)])).toMatchObject({ winner: "b", by: "points", pointsA: 43, pointsB: 45 });
    expect(matchWinner([s(25, 10), s(20, 25)])).toMatchObject({ winner: "a", by: "points" });
  });

  it("a set level on points counts for nobody", () => {
    // 1:0 in sets, the second stopped at 12:12.
    expect(matchWinner([s(25, 20), s(12, 12)])).toMatchObject({ setsA: 1, setsB: 0, winner: "a", by: "sets" });
  });

  it("sets and points both level → null, the organizer decides", () => {
    expect(matchWinner([s(25, 20), s(20, 25)])).toMatchObject({ winner: null, by: null });
    expect(matchWinner([])).toMatchObject({ winner: null, by: null });
  });

  it("a 0:0 set counts for nothing", () => {
    expect(matchWinner([s(25, 20), s(0, 0), s(0, 0)])).toMatchObject({ setsA: 1, setsB: 0, winner: "a" });
    expect(matchWinner([s(0, 0)])).toMatchObject({ setsA: 0, setsB: 0, winner: null });
  });
});
