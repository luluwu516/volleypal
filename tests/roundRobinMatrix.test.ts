import { describe, it, expect } from "vitest";
import { findCells } from "../components/ranking/RoundRobinMatrix";
import type { Match, MatchSet } from "../lib/db/types";

const m = (f: Partial<Match>): Match =>
  ({ id: "", stage: "group", group_label: "A", status: "finished", scheduled_at: null, winner_team_id: null, ...f }) as Match;
const sets = (id: string, ss: Array<[number, number]>) =>
  ss.map(([score_a, score_b], i) => ({ match_id: id, set_no: i + 1, score_a, score_b }) as MatchSet);
const index = (all: MatchSet[]) => {
  const out = new Map<string, MatchSet[]>();
  for (const s of all) out.set(s.match_id, [...(out.get(s.match_id) ?? []), s]);
  return out;
};

describe("findCells: one matrix cell", () => {
  it("a double round robin lists both matches, earliest first", () => {
    const matches = [
      m({ id: "late", team_a_id: "y", team_b_id: "x", winner_team_id: "y", scheduled_at: "2027-05-15T20:00:00Z" }),
      m({ id: "early", team_a_id: "x", team_b_id: "y", winner_team_id: "x", scheduled_at: "2027-05-15T17:00:00Z" }),
    ];
    const s = index([...sets("early", [[25, 20], [25, 20]]), ...sets("late", [[25, 20], [20, 25], [15, 10]])]);
    expect(findCells(matches, s, "x", "y").map((c) => [c.id, `${c.setsForRow}-${c.setsForCol}`, c.rowWon])).toEqual([
      ["early", "2-0", true],
      ["late", "1-2", false],
    ]);
  });

  it("the winner is the recorded one: 1:1 won on points", () => {
    const matches = [m({ id: "g", team_a_id: "x", team_b_id: "y", winner_team_id: "y" })];
    const s = index(sets("g", [[25, 23], [16, 25]]));
    expect(findCells(matches, s, "y", "x")[0]).toMatchObject({ setsForRow: 1, setsForCol: 1, rowWon: true });
    expect(findCells(matches, s, "x", "y")[0].rowWon).toBe(false);
  });
});
