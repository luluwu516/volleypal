import { describe, it, expect } from "vitest";
import { formatOfSchedule, placementBands } from "../lib/ranking-helpers";
import { buildFullSchedule, seedIntoGroups } from "../lib/scheduler";
import { deriveFormat, type FormatConfig } from "../lib/tournamentFormat";
import type { Match } from "../lib/db/types";

/** A generated schedule as DB rows, group stage finished with side A winning. */
function matchesFor(config: Partial<FormatConfig> & { numTeams: number }, groupsDone = true): Match[] {
  const format = deriveFormat({ numGroups: 2, groupRounds: 1, ...config });
  const teams = seedIntoGroups(Array.from({ length: format.numTeams }, (_, i) => `t${i + 1}`), format.numGroups);
  const s = buildFullSchedule({ teams, format, numCourts: 2, matchDurationMin: 30, startsAt: new Date("2027-05-15T16:00:00Z") });
  return [...s.groupMatches, ...s.knockoutMatches].map((m, i) => ({
    id: `m${i}`,
    tournament_id: "x",
    stage: m.stage,
    group_label: m.groupLabel,
    tier: m.tier,
    round: m.round,
    slot: m.slot,
    court: m.court,
    scheduled_at: m.scheduledAt.toISOString(),
    team_a_id: m.teamAId,
    team_b_id: m.teamBId,
    team_a_from: m.teamAFrom,
    team_b_from: m.teamBFrom,
    referee_from: m.refereeFrom,
    status: m.stage === "group" && groupsDone ? "finished" : "pending",
    serving_team_id: null,
    winner_team_id: m.stage === "group" && groupsDone ? m.teamAId : null,
    referee_team_id: m.refereeTeamId,
    started_at: null,
    created_at: "",
    updated_at: "",
  }));
}

describe("formatOfSchedule: the format the generated matches actually have", () => {
  const cases: Array<Partial<FormatConfig> & { numTeams: number }> = [
    { numTeams: 8 },
    { numTeams: 6 },
    { numTeams: 12, numGroups: 4 },
    { numTeams: 16, numGroups: 2 },
    { numTeams: 12, tierOptions: [{ tier: "silver", play: false }, { tier: "gold", third_place: false }] },
    { numTeams: 16, numGroups: 4, tierOptions: [{ tier: "bronze", play: false }] },
  ];
  for (const c of cases) {
    it(JSON.stringify(c), () => {
      const want = deriveFormat({ numGroups: 2, groupRounds: 1, ...c });
      const got = formatOfSchedule(matchesFor(c))!;
      expect(got.tiers.map((t) => [t.tier, t.played, t.thirdPlace, t.places])).toEqual(
        want.tiers.map((t) => [t.tier, t.played, t.thirdPlace, t.places]),
      );
      expect(got.unbracketed).toEqual(want.unbracketed);
    });
  }

  it("no group matches → null", () => {
    expect(formatOfSchedule([])).toBeNull();
  });
});

describe("placementBands: unplayed tiers and ranks below bronze", () => {
  it("2 × 6, silver not played: one band, 5-8, listed once the groups are done", () => {
    const matches = matchesFor({ numTeams: 12, tierOptions: [{ tier: "silver", play: false }] });
    const bands = placementBands(matches, []);
    expect(bands.map((b) => [b.tier, b.places])).toEqual([["silver", [5, 8]]]);
    expect(bands[0].rows!.map((r) => r.place)).toEqual([5, 6, 7, 8]);
    // Every #3 before any #4.
    expect(bands[0].rows!.map((r) => r.rank)).toEqual([3, 3, 4, 4]);
  });

  it("2 × 8: 13-16 by group record", () => {
    const bands = placementBands(matchesFor({ numTeams: 16 }), []);
    expect(bands.map((b) => [b.tier, b.places])).toEqual([[null, [13, 16]]]);
  });

  it("rows are null until the group stage is over", () => {
    const bands = placementBands(matchesFor({ numTeams: 16 }, false), []);
    expect(bands[0].rows).toBeNull();
  });

  it("nothing to list when every tier is played", () => {
    expect(placementBands(matchesFor({ numTeams: 8 }), [])).toEqual([]);
  });
});
