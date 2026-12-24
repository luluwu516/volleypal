import { describe, expect, it } from "vitest";
import { currentSet } from "@/lib/currentSet";

const set = (set_no: number, score_a: number, score_b: number) => ({ set_no, score_a, score_b });

describe("currentSet", () => {
  it("the last set with points, not a 0:0 row after it", () => {
    expect(currentSet([set(1, 25, 20), set(2, 10, 8), set(3, 0, 0)])).toBe(2);
  });

  it("rows out of order still give the highest set with points", () => {
    expect(currentSet([set(2, 3, 1), set(1, 25, 20)])).toBe(2);
  });

  it("no points anywhere → set 1", () => {
    expect(currentSet([set(1, 0, 0), set(2, 0, 0)])).toBe(1);
  });

  it("no sets → set 1", () => {
    expect(currentSet([])).toBe(1);
  });
});
