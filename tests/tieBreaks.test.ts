import { describe, it, expect } from "vitest";
import {
  groupStandings,
  standingsForGroup,
  tiesToDecide,
  placementBands,
} from "../lib/ranking-helpers";
import { planKnockoutFills, type FillMatch } from "../lib/autoFillKnockout";
import type { Match, MatchSet, MatchStatus } from "../lib/db/types";

// Hand-built group stage. Each game: [group, a, b, sets, status?]; the
// winner is whoever won more sets (or side A on a level count).
type Game = [string, string, string, Array<[number, number]>, MatchStatus?];

function build(games: Game[], knockout: Partial<Match>[] = []): { matches: Match[]; sets: MatchSet[] } {
  const matches: Match[] = [];
  const sets: MatchSet[] = [];
  games.forEach(([group, a, b, ss, status = "finished"], i) => {
    const won = ss.filter(([x, y]) => x > y).length >= ss.filter(([x, y]) => y > x).length;
    matches.push(row({
      id: `g${i}`,
      stage: "group",
      group_label: group,
      team_a_id: a,
      team_b_id: b,
      status,
      winner_team_id: status === "finished" ? (won ? a : b) : null,
    }));
    ss.forEach(([x, y], n) => sets.push({ match_id: `g${i}`, set_no: n + 1, score_a: x, score_b: y } as MatchSet));
  });
  knockout.forEach((k, i) => matches.push(row({ id: `k${i}`, stage: "knockout", ...k })));
  return { matches, sets };
}

function row(f: Partial<Match>): Match {
  return {
    id: "",
    tournament_id: "t",
    stage: "group",
    group_label: null,
    tier: null,
    round: null,
    slot: 1,
    court: 1,
    scheduled_at: "2027-05-15T16:00:00Z",
    team_a_id: null,
    team_b_id: null,
    team_a_from: null,
    team_b_from: null,
    referee_from: null,
    status: "pending",
    serving_team_id: null,
    winner_team_id: null,
    referee_team_id: null,
    started_at: null,
    created_at: "",
    updated_at: "",
    ...f,
  } as Match;
}

/** The same game with another status. */
const withStatus = ([g, a, b, ss]: Game, status: MatchStatus): Game => [g, a, b, ss, status];

const W: Array<[number, number]> = [[25, 20], [25, 20]]; // side A 2:0, same score every time
const L: Array<[number, number]> = [[20, 25], [20, 25]];

// Group A: a1 beats everyone; a2 > a3 > a4 > a2 with identical scores, so
// those three are level on every criterion (a D24 step 6 tie).
const GROUP_A: Game[] = [
  ["A", "a1", "a2", W],
  ["A", "a1", "a3", W],
  ["A", "a1", "a4", W],
  ["A", "a2", "a3", W], // a2 > a3
  ["A", "a3", "a4", W], // a3 > a4
  ["A", "a4", "a2", W], // a4 > a2
];
// Group B: no ties.
const GROUP_B: Game[] = [
  ["B", "b1", "b2", W],
  ["B", "b1", "b3", W],
  ["B", "b1", "b4", W],
  ["B", "b2", "b3", W],
  ["B", "b2", "b4", W],
  ["B", "b3", "b4", W],
];

describe("standingsForGroup", () => {
  it("a canceled or unfinished match doesn't count", () => {
    const { matches, sets } = build([
      ["A", "a1", "a2", W],
      ["A", "a1", "a3", L, "canceled"],
      ["A", "a2", "a3", L, "live"],
    ]);
    const s = standingsForGroup(matches, sets, "A", ["a1", "a2", "a3"]);
    expect(s.find((r) => r.teamId === "a1")).toMatchObject({ wins: 1, losses: 0, setsWon: 2 });
    expect(s.find((r) => r.teamId === "a3")).toMatchObject({ wins: 0, losses: 0, matchesPlayed: 0 });
  });

  it("tie marks only once the group's matches are all over", () => {
    const live = build([...GROUP_A.slice(0, 5), withStatus(GROUP_A[5], "live")]);
    expect(standingsForGroup(live.matches, live.sets, "A", ["a1", "a2", "a3", "a4"]).every((r) => r.tie === null)).toBe(true);

    const done = build(GROUP_A);
    const s = standingsForGroup(done.matches, done.sets, "A", ["a1", "a2", "a3", "a4"]);
    expect(s[0]).toMatchObject({ teamId: "a1", tie: null });
    expect(s.slice(1).map((r) => r.tie)).toEqual([
      { teamIds: ["a2", "a3", "a4"], decided: false },
      { teamIds: ["a2", "a3", "a4"], decided: false },
      { teamIds: ["a2", "a3", "a4"], decided: false },
    ]);
  });

  it("the organizer's order applies", () => {
    const { matches, sets } = build(GROUP_A);
    const s = standingsForGroup(matches, sets, "A", ["a1", "a2", "a3", "a4"], {
      tieOrders: [["a4", "a2", "a3"]],
    });
    expect(s.map((r) => r.teamId)).toEqual(["a1", "a4", "a2", "a3"]);
    expect(s[1].tie?.decided).toBe(true);
  });
});

describe("groupStandings (what autoFill reads): undecided places are empty", () => {
  it("null where an undecided tie sits, ids elsewhere", () => {
    const { matches, sets } = build([...GROUP_A, ...GROUP_B]);
    expect(groupStandings(matches, sets)).toEqual({
      A: ["a1", null, null, null],
      B: ["b1", "b2", "b3", "b4"],
    });
  });

  it("filled once the organizer has decided", () => {
    const { matches, sets } = build([...GROUP_A, ...GROUP_B]);
    expect(groupStandings(matches, sets, { tieOrders: [["a3", "a2", "a4"]] }).A).toEqual(["a1", "a3", "a2", "a4"]);
  });

  it("autoFill leaves exactly those slots empty", () => {
    const { matches, sets } = build([...GROUP_A, ...GROUP_B]);
    const src = (group: string, rank: number) => ({ type: "group_rank" as const, group, rank });
    const ko: FillMatch[] = [
      ["gold", 1, src("A", 1), src("B", 2)],
      ["gold", 2, src("B", 1), src("A", 2)],
      ["silver", 1, src("A", 3), src("B", 4)],
    ].map(([tier, slot, a, b], i) => ({
      id: `k${i}`,
      stage: "knockout",
      group_label: null,
      tier: tier as "gold" | "silver",
      round: "semifinal",
      slot: slot as number,
      status: "pending",
      team_a_id: null,
      team_b_id: null,
      team_a_from: a as ReturnType<typeof src>,
      team_b_from: b as ReturnType<typeof src>,
      referee_team_id: null,
      referee_from: null,
      winner_team_id: null,
    }));
    const fills = planKnockoutFills(
      [...(matches as unknown as FillMatch[]), ...ko],
      groupStandings(matches, sets),
    );
    expect(fills).toEqual([
      { id: "k0", team_a_id: "a1", team_b_id: "b2" },
      { id: "k1", team_a_id: "b1" },
      { id: "k2", team_b_id: "b4" },
    ]);
  });
});

// 2 × 4 with both tiers played, so no places are decided by group record
// (without knockout rows, formatOfSchedule reads silver as not played).
const KO_2x4: Partial<Match>[] = (["gold", "silver"] as const).flatMap((tier) => [
  { tier, round: "semifinal", slot: 1 },
  { tier, round: "semifinal", slot: 2 },
  { tier, round: "final", slot: 1 },
  { tier, round: "third_place", slot: 1 },
]);

describe("tiesToDecide: what the organizer is asked about", () => {
  it("nothing while the group is still playing", () => {
    const { matches, sets } = build([...GROUP_A.slice(0, 5), withStatus(GROUP_A[5], "pending"), ...GROUP_B], KO_2x4);
    expect(tiesToDecide(matches, sets, [])).toEqual([]);
  });

  it("an in-group tie, with its places, once the group is over", () => {
    const { matches, sets } = build([...GROUP_A, ...GROUP_B], KO_2x4);
    expect(tiesToDecide(matches, sets, [])).toEqual([
      { label: "A 組第 2-4 名", teamIds: ["a2", "a3", "a4"], decided: false },
    ]);
  });

  it("a decided tie is still listed (it can be changed), in the decided order", () => {
    const { matches, sets } = build([...GROUP_A, ...GROUP_B], KO_2x4);
    expect(tiesToDecide(matches, sets, [["a4", "a3", "a2"]])).toEqual([
      { label: "A 組第 2-4 名", teamIds: ["a4", "a3", "a2"], decided: true },
    ]);
  });

  it("a cross-group tie in a place band (2 × 3, silver not played → 5-6 by group record)", () => {
    // Both groups identical in shape: x1 > x2 > x3, same scores. The two #3s
    // are level on everything across groups.
    const games: Game[] = [
      ["A", "a1", "a2", W], ["A", "a1", "a3", W], ["A", "a2", "a3", W],
      ["B", "b1", "b2", W], ["B", "b1", "b3", W], ["B", "b2", "b3", W],
    ];
    const { matches, sets } = build(games, [
      { tier: "gold", round: "semifinal", slot: 1 },
      { tier: "gold", round: "semifinal", slot: 2 },
      { tier: "gold", round: "final", slot: 1 },
      { tier: "gold", round: "third_place", slot: 1 },
    ]);
    expect(placementBands(matches, sets)[0].places).toEqual([5, 6]);
    expect(tiesToDecide(matches, sets, [])).toEqual([
      { label: "第 5-6 名（各組第 3 名比較）", teamIds: ["a3", "b3"], decided: false },
    ]);
    const band = placementBands(matches, sets, { tieOrders: [["b3", "a3"]] })[0];
    expect(band.rows!.map((r) => [r.place, r.teamId, r.tie?.decided])).toEqual([[5, "b3", true], [6, "a3", true]]);
  });

  // 2 × 3, silver not played. Group A is a three-way cycle with identical
  // scores (undecided until the organizer orders it); group B has no ties.
  const CYCLE_2x3: Game[] = [
    ["A", "a1", "a2", W], ["A", "a2", "a3", W], ["A", "a3", "a1", W],
    ["B", "b1", "b2", W], ["B", "b1", "b3", W], ["B", "b2", "b3", W],
  ];
  const GOLD_ONLY: Partial<Match>[] = [
    { tier: "gold", round: "semifinal", slot: 1 },
    { tier: "gold", round: "semifinal", slot: 2 },
    { tier: "gold", round: "final", slot: 1 },
    { tier: "gold", round: "third_place", slot: 1 },
  ];

  it("an undecided in-group tie on the band's ranks holds the band back", () => {
    const { matches, sets } = build(CYCLE_2x3, GOLD_ONLY);
    // Without the hold, A's #3 would be a3 — only because its id sorts last.
    const [band] = placementBands(matches, sets);
    expect(band).toMatchObject({ places: [5, 6], rows: null, waitingForTie: true });
    expect(tiesToDecide(matches, sets, [])).toEqual([
      { label: "A 組第 1-3 名", teamIds: ["a1", "a2", "a3"], decided: false },
    ]);
  });

  it("once the group's tie is decided, the band lists that group's real #3", () => {
    const { matches, sets } = build(CYCLE_2x3, GOLD_ONLY);
    const [band] = placementBands(matches, sets, { tieOrders: [["a3", "a1", "a2"]] });
    expect(band.waitingForTie).toBe(false);
    // a2 is A's #3 now (1 win, ahead of b3's 0), not the placeholder a3.
    expect(band.rows!.map((r) => [r.place, r.teamId, r.group, r.rank])).toEqual([
      [5, "a2", "A", 3],
      [6, "b3", "B", 3],
    ]);
  });
});
