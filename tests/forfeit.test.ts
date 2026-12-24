import { describe, it, expect } from "vitest";
import { forfeitRefusal } from "../lib/forfeit";

const base = { status: "pending" as const, teamAId: "a", teamBId: "b", sets: [] };

describe("forfeitRefusal: when the scoring screen offers 棄權", () => {
  it("a pending or live match nobody has scored in", () => {
    expect(forfeitRefusal(base)).toBeNull();
    expect(forfeitRefusal({ ...base, status: "live" })).toBeNull();
  });

  it("a 0:0 set (a point taken back) still counts as no score", () => {
    expect(forfeitRefusal({ ...base, status: "live", sets: [{ score_a: 0, score_b: 0 }] })).toBeNull();
  });

  it("refused once either side has a point, in any set", () => {
    expect(forfeitRefusal({ ...base, status: "live", sets: [{ score_a: 1, score_b: 0 }] })).toBe("has_points");
    expect(
      forfeitRefusal({ ...base, status: "live", sets: [{ score_a: 0, score_b: 0 }, { score_a: 0, score_b: 1 }] }),
    ).toBe("has_points");
  });

  it("refused when finished or canceled", () => {
    expect(forfeitRefusal({ ...base, status: "finished" })).toBe("not_open");
    expect(forfeitRefusal({ ...base, status: "canceled" })).toBe("not_open");
  });

  it("refused while a knockout team is still unknown", () => {
    expect(forfeitRefusal({ ...base, teamBId: null })).toBe("teams_unknown");
  });
});
