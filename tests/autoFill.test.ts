import { describe, it, expect } from "vitest";
import {
  planKnockoutFills,
  planUnfills,
  groupStageComplete,
  type FillMatch,
  type FillUpdate,
  type UnfillClear,
} from "../lib/autoFillKnockout";
import { buildFullSchedule, seedIntoGroups } from "../lib/scheduler";
import { deriveFormat, type FormatConfig } from "../lib/tournamentFormat";

/** A generated schedule as DB rows: ids, pending, nothing filled. */
function rowsFor(config: Partial<FormatConfig> & { numTeams: number }) {
  const format = deriveFormat({ numGroups: 2, groupRounds: 1, ...config });
  const teams = seedIntoGroups(
    Array.from({ length: format.numTeams }, (_, i) => `t${i + 1}`),
    format.numGroups,
  );
  const { groupMatches, knockoutMatches } = buildFullSchedule({
    teams,
    format,
    numCourts: 2,
    matchDurationMin: 30,
    startsAt: new Date("2026-06-01T09:00:00-07:00"),
  });
  const rows: FillMatch[] = [...groupMatches, ...knockoutMatches].map((m, i) => ({
    id: `m${i + 1}`,
    stage: m.stage,
    group_label: m.groupLabel,
    tier: m.tier,
    round: m.round,
    slot: m.slot,
    status: "pending",
    team_a_id: m.teamAId,
    team_b_id: m.teamBId,
    team_a_from: m.teamAFrom,
    team_b_from: m.teamBFrom,
    referee_team_id: m.refereeTeamId,
    referee_from: m.refereeFrom,
    winner_team_id: null,
  }));
  // Standings: each group's teams in the order they were seeded into it.
  const standings: Record<string, string[]> = {};
  for (const t of teams) (standings[t.groupLabel] ??= []).push(t.id);
  return { format, rows, standings };
}

function apply(rows: FillMatch[], updates: FillUpdate[]) {
  for (const u of updates) {
    const r = rows.find((x) => x.id === u.id)!;
    if (u.team_a_id !== undefined) r.team_a_id = u.team_a_id;
    if (u.team_b_id !== undefined) r.team_b_id = u.team_b_id;
    if (u.referee_team_id !== undefined) r.referee_team_id = u.referee_team_id;
  }
}

function finishGroups(rows: FillMatch[]) {
  for (const r of rows) if (r.stage === "group") {
    r.status = "finished";
    r.winner_team_id = r.team_a_id;
  }
}

/** Finish every knockout match whose two teams are known; side A wins. */
function finishPlayable(rows: FillMatch[]) {
  let n = 0;
  for (const r of rows) {
    if (r.stage === "knockout" && r.status === "pending" && r.team_a_id && r.team_b_id) {
      r.status = "finished";
      r.winner_team_id = r.team_a_id;
      n++;
    }
  }
  return n;
}

const at = (rows: FillMatch[], tier: string, round: string, slot = 1) =>
  rows.find((r) => r.tier === tier && r.round === round && r.slot === slot)!;

describe("group_rank slots fill when the group stage is over", () => {
  it("nothing fills while a group match is still pending", () => {
    const { rows, standings } = rowsFor({ numTeams: 8 });
    finishGroups(rows);
    rows.find((r) => r.stage === "group")!.status = "live";
    expect(groupStageComplete(rows)).toBe(false);
    expect(planKnockoutFills(rows, standings)).toEqual([]);
  });

  it("a canceled group match counts as over (it doesn't count toward standings either)", () => {
    const { rows } = rowsFor({ numTeams: 8 });
    finishGroups(rows);
    rows.find((r) => r.stage === "group")!.status = "canceled";
    expect(groupStageComplete(rows)).toBe(true);
  });

  it("no standings passed → no group_rank fills, even when the stage is done", () => {
    const { rows } = rowsFor({ numTeams: 8 });
    finishGroups(rows);
    expect(planKnockoutFills(rows, null)).toEqual([]);
  });

  it("2 × 4: gold A1–B2 / B1–A2, silver A3–B4 / B3–A4", () => {
    const { rows, standings } = rowsFor({ numTeams: 8 });
    finishGroups(rows);
    apply(rows, planKnockoutFills(rows, standings));
    const [A, B] = [standings.A, standings.B];
    expect([at(rows, "gold", "semifinal", 1).team_a_id, at(rows, "gold", "semifinal", 1).team_b_id]).toEqual([A[0], B[1]]);
    expect([at(rows, "gold", "semifinal", 2).team_a_id, at(rows, "gold", "semifinal", 2).team_b_id]).toEqual([B[0], A[1]]);
    expect([at(rows, "silver", "semifinal", 1).team_a_id, at(rows, "silver", "semifinal", 1).team_b_id]).toEqual([A[2], B[3]]);
    // Finals wait for their semis.
    expect(at(rows, "gold", "final").team_a_id).toBeNull();
  });

  it("4 × 3: every tier's semis are A–D, B–C of its rank", () => {
    const { rows, standings } = rowsFor({ numTeams: 12, numGroups: 4 });
    finishGroups(rows);
    apply(rows, planKnockoutFills(rows, standings));
    const { A, B, C, D } = standings;
    for (const [tier, r] of [["gold", 0], ["silver", 1], ["bronze", 2]] as const) {
      expect(at(rows, tier, "semifinal", 1)).toMatchObject({ team_a_id: A[r], team_b_id: D[r] });
      expect(at(rows, tier, "semifinal", 2)).toMatchObject({ team_a_id: B[r], team_b_id: C[r] });
    }
  });

  it("2 × 3: the two #3s go straight into the 5-6 game", () => {
    const { rows, standings } = rowsFor({ numTeams: 6 });
    finishGroups(rows);
    apply(rows, planKnockoutFills(rows, standings));
    expect(at(rows, "silver", "final")).toMatchObject({
      team_a_id: standings.A[2],
      team_b_id: standings.B[2],
    });
  });
});

describe("winner / loser slots fill when that match is over", () => {
  it("final gets the semi winners, third place the losers, once each semi ends", () => {
    const { rows, standings } = rowsFor({ numTeams: 8 });
    finishGroups(rows);
    apply(rows, planKnockoutFills(rows, standings));

    const s1 = at(rows, "gold", "semifinal", 1);
    s1.status = "finished";
    s1.winner_team_id = s1.team_b_id;
    apply(rows, planKnockoutFills(rows, standings));
    // Only semi 1 is over: its side of the final fills, the other waits.
    expect(at(rows, "gold", "final")).toMatchObject({ team_a_id: s1.team_b_id, team_b_id: null });
    expect(at(rows, "gold", "third_place")).toMatchObject({ team_a_id: s1.team_a_id, team_b_id: null });

    const s2 = at(rows, "gold", "semifinal", 2);
    s2.status = "finished";
    s2.winner_team_id = s2.team_a_id;
    apply(rows, planKnockoutFills(rows, standings));
    expect(at(rows, "gold", "final")).toMatchObject({ team_a_id: s1.team_b_id, team_b_id: s2.team_a_id });
    expect(at(rows, "gold", "third_place")).toMatchObject({ team_a_id: s1.team_a_id, team_b_id: s2.team_b_id });
    // Silver is untouched by gold results.
    expect(at(rows, "silver", "final").team_a_id).toBeNull();
  });

  it("a finished match without a recorded winner fills nothing", () => {
    const { rows, standings } = rowsFor({ numTeams: 8 });
    finishGroups(rows);
    apply(rows, planKnockoutFills(rows, standings));
    at(rows, "gold", "semifinal", 1).status = "finished";
    expect(planKnockoutFills(rows, standings)).toEqual([]);
  });

  it("a canceled semi fills nothing from it", () => {
    const { rows, standings } = rowsFor({ numTeams: 8 });
    finishGroups(rows);
    apply(rows, planKnockoutFills(rows, standings));
    const s1 = at(rows, "gold", "semifinal", 1);
    s1.status = "canceled";
    s1.winner_team_id = s1.team_a_id;
    expect(planKnockoutFills(rows, standings)).toEqual([]);
  });
});

describe("only empty slots are filled", () => {
  it("an admin's manual team survives, and the empty side still fills", () => {
    const { rows, standings } = rowsFor({ numTeams: 8 });
    finishGroups(rows);
    const semi = at(rows, "gold", "semifinal", 1);
    semi.team_a_id = "manual";
    const updates = planKnockoutFills(rows, standings);
    const mine = updates.find((u) => u.id === semi.id)!;
    expect(mine.team_a_id).toBeUndefined();
    expect(mine.team_b_id).toBe(standings.B[1]);
  });

  it("running it again after everything is filled changes nothing", () => {
    const { rows, standings } = rowsFor({ numTeams: 8 });
    finishGroups(rows);
    apply(rows, planKnockoutFills(rows, standings));
    expect(planKnockoutFills(rows, standings)).toEqual([]);
  });
});

describe("the whole bracket advances in every structure", () => {
  // Play every configuration to the end — side A always wins — and check each
  // filled slot against what its source says, independently of the planner.
  const CONFIGS: Array<Partial<FormatConfig> & { numTeams: number }> = [
    { numTeams: 4 },
    { numTeams: 6 },
    { numTeams: 8 },
    { numTeams: 10 },
    { numTeams: 12 },
    { numTeams: 16 },
    { numTeams: 8, numGroups: 4 },
    { numTeams: 12, numGroups: 4 },
    { numTeams: 16, numGroups: 4 },
    { numTeams: 12, tierOptions: [{ tier: "silver", play: false }, { tier: "gold", third_place: false }] },
    { numTeams: 12, numGroups: 4, tierOptions: [{ tier: "bronze", third_place: false }] },
  ];
  for (const config of CONFIGS) {
    it(JSON.stringify(config), () => {
      const { rows, standings } = rowsFor(config);
      finishGroups(rows);
      apply(rows, planKnockoutFills(rows, standings));
      // Each pass finishes what's playable and fills what that unlocks.
      for (let pass = 0; pass < 5 && finishPlayable(rows) > 0; pass++) {
        apply(rows, planKnockoutFills(rows, standings));
      }
      const knockout = rows.filter((r) => r.stage === "knockout");
      expect(knockout.every((r) => r.status === "finished")).toBe(true);
      for (const r of knockout) {
        for (const [from, id] of [[r.team_a_from, r.team_a_id], [r.team_b_from, r.team_b_id]] as const) {
          if (!from) throw new Error("knockout slot without a source");
          if (from.type === "group_rank") {
            expect(id).toBe(standings[from.group][from.rank - 1]);
          } else {
            const src = at(rows, from.tier, from.round, from.slot);
            expect(id).toBe(from.type === "winner" ? src.team_a_id : src.team_b_id);
          }
        }
      }
    });
  }
});

describe("D13: the planned referee fills like a team", () => {
  it("a loser-sourced referee fills once its match is finished", () => {
    const { rows, standings } = rowsFor({ numTeams: 8 });
    const final = at(rows, "gold", "final");
    expect(final.referee_from?.type).toBe("loser");
    finishGroups(rows);
    for (let i = 0; i < 6; i++) {
      apply(rows, planKnockoutFills(rows, standings));
      finishPlayable(rows);
    }
    expect(final.referee_team_id).toBeTruthy();
  });

  it("a referee already set (by hand) is never replaced", () => {
    const { rows, standings } = rowsFor({ numTeams: 8 });
    const semi = at(rows, "gold", "semifinal", 1);
    expect(semi.referee_from).not.toBeNull();
    semi.referee_team_id = "t8";
    finishGroups(rows);
    const u = planKnockoutFills(rows, standings).find((x) => x.id === semi.id);
    expect(u?.referee_team_id).toBeUndefined();
  });

  it("no plan (referee_from null, e.g. cleared by hand) → nothing fills", () => {
    const { rows, standings } = rowsFor({ numTeams: 8 });
    const semi = at(rows, "gold", "semifinal", 1);
    semi.referee_from = null;
    finishGroups(rows);
    const u = planKnockoutFills(rows, standings).find((x) => x.id === semi.id);
    expect(u?.referee_team_id).toBeUndefined();
  });

  it("group_rank referees wait for the group stage like teams do", () => {
    const { rows, standings } = rowsFor({ numTeams: 8 });
    const semi = at(rows, "gold", "semifinal", 1);
    semi.referee_from = { type: "group_rank", group: "A", rank: 3 };
    expect(planKnockoutFills(rows, standings).find((x) => x.id === semi.id)).toBeUndefined();
    finishGroups(rows);
    const u = planKnockoutFills(rows, standings).find((x) => x.id === semi.id);
    expect(u?.referee_team_id).toBe(standings.A[2]);
  });
});

function clear(rows: FillMatch[], clears: UnfillClear[]) {
  for (const c of clears) {
    const r = rows.find((x) => x.id === c.id)!;
    if (c.team_a) r.team_a_id = null;
    if (c.team_b) r.team_b_id = null;
    if (c.referee) r.referee_team_id = null;
  }
}

describe("taking a result back (planUnfills)", () => {
  /** 2 × 4 with the group stage done and the semis filled. */
  function semisFilled() {
    const { rows, standings } = rowsFor({ numTeams: 8 });
    finishGroups(rows);
    apply(rows, planKnockoutFills(rows, standings));
    return { rows, standings };
  }

  it("semi finished → reopened → finished the other way: the final gets the new winner", () => {
    const { rows, standings } = semisFilled();
    const s1 = at(rows, "gold", "semifinal", 1);
    const [x, y] = [s1.team_a_id!, s1.team_b_id!];
    s1.status = "finished";
    s1.winner_team_id = x;
    apply(rows, planKnockoutFills(rows, standings));
    expect(at(rows, "gold", "final").team_a_id).toBe(x);
    expect(at(rows, "gold", "third_place").team_a_id).toBe(y);

    // Reopened: the status route writes the status first, then clears.
    s1.status = "live";
    s1.winner_team_id = null;
    const plan = planUnfills(rows, s1.id);
    expect(plan.blocked).toEqual([]);
    clear(rows, plan.clears);
    expect(at(rows, "gold", "final").team_a_id).toBeNull();
    expect(at(rows, "gold", "third_place").team_a_id).toBeNull();

    s1.status = "finished";
    s1.winner_team_id = y;
    apply(rows, planKnockoutFills(rows, standings));
    expect(at(rows, "gold", "final").team_a_id).toBe(y);
    expect(at(rows, "gold", "third_place").team_a_id).toBe(x);
  });

  it("a referee filled from the reopened match is cleared too", () => {
    const { rows } = semisFilled();
    const s1 = at(rows, "gold", "semifinal", 1);
    s1.status = "finished";
    s1.winner_team_id = s1.team_a_id;
    const final = at(rows, "gold", "final");
    final.referee_from = { type: "loser", tier: "gold", round: "semifinal", slot: 1 };
    final.referee_team_id = s1.team_b_id;
    s1.status = "live";
    const c = planUnfills(rows, s1.id).clears.find((x) => x.id === final.id);
    expect(c?.referee).toBe(true);
  });

  it("a group result changed: that group's knockout slots clear and refill from the new standings", () => {
    const { rows, standings } = semisFilled();
    const [A, B] = [[...standings.A], [...standings.B]];
    const g = rows.find((r) => r.stage === "group" && r.group_label === "A")!;
    g.status = "live";
    g.winner_team_id = null;
    const plan = planUnfills(rows, g.id);
    expect(plan.blocked).toEqual([]);
    clear(rows, plan.clears);
    // Group A's slots are empty; group B's are untouched.
    expect(at(rows, "gold", "semifinal", 1)).toMatchObject({ team_a_id: null, team_b_id: B[1] });
    expect(at(rows, "gold", "semifinal", 2)).toMatchObject({ team_a_id: B[0], team_b_id: null });

    // The corrected result swaps A's top two.
    g.status = "finished";
    const newStandings = { ...standings, A: [A[1], A[0], A[2], A[3]] };
    apply(rows, planKnockoutFills(rows, newStandings));
    expect(at(rows, "gold", "semifinal", 1).team_a_id).toBe(A[1]);
    expect(at(rows, "gold", "semifinal", 2).team_b_id).toBe(A[0]);
  });

  it("the next round already started → blocked, nothing cleared", () => {
    const { rows } = semisFilled();
    const s1 = at(rows, "gold", "semifinal", 1);
    const g = rows.find((r) => r.stage === "group" && r.group_label === "A")!;
    s1.status = "live";
    const plan = planUnfills(rows, g.id);
    expect(plan.blocked.map((m) => m.id)).toEqual([s1.id]);
    expect(plan.clears.find((c) => c.id === s1.id)).toBeUndefined();
  });

  it("a started match whose referee alone came from the change: not blocked, not cleared", () => {
    const { rows } = semisFilled();
    const s1 = at(rows, "gold", "semifinal", 1);
    s1.status = "finished";
    s1.winner_team_id = s1.team_a_id;
    const final = at(rows, "gold", "final");
    final.status = "live";
    final.team_a_id = null; // its teams don't come from semi 1 here
    final.referee_from = { type: "loser", tier: "gold", round: "semifinal", slot: 1 };
    final.referee_team_id = s1.team_b_id;
    s1.status = "live";
    let plan = planUnfills(rows, s1.id);
    expect(plan.blocked).toEqual([]);
    expect(plan.clears.find((c) => c.id === final.id)).toBeUndefined();

    // A team from semi 1 as well → blocked as before.
    final.team_a_id = s1.team_a_id;
    plan = planUnfills(rows, s1.id);
    expect(plan.blocked.map((m) => m.id)).toContain(final.id);
    expect(plan.clears.find((c) => c.id === final.id)).toBeUndefined();
  });

  it("a team or referee set by hand (no source) is never cleared", () => {
    const { rows } = semisFilled();
    const s1 = at(rows, "gold", "semifinal", 1);
    s1.team_a_from = null; // assigned by hand
    s1.referee_from = null;
    s1.referee_team_id = "t8";
    const g = rows.find((r) => r.stage === "group" && r.group_label === "A")!;
    const c = planUnfills(rows, g.id).clears.find((x) => x.id === s1.id);
    expect(c?.team_a).toBeUndefined();
    expect(c?.referee).toBeUndefined();
  });

  it("an empty slot, or a match the source doesn't feed, isn't listed", () => {
    const { rows } = semisFilled();
    const s1 = at(rows, "gold", "semifinal", 1);
    // Nothing filled from semi 1 yet.
    expect(planUnfills(rows, s1.id)).toEqual({ clears: [], blocked: [] });
  });
});
