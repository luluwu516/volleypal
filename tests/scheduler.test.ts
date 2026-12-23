import { describe, it, expect } from "vitest";
import {
  roundRobinPairs,
  scheduleGroupStage,
  buildFullSchedule,
  seedIntoGroups,
  type SchedulerInput,
  type ScheduledMatch,
} from "../lib/scheduler";
import { deriveFormat, type FormatConfig } from "../lib/tournamentFormat";

const START = new Date("2026-06-01T09:00:00-07:00");

/** Teams t1..tN seeded in order, snaked into groups like the generate route. */
function makeInput(
  config: Partial<FormatConfig> & { numTeams: number },
  numCourts = 2,
): SchedulerInput {
  const format = deriveFormat({ numGroups: 2, groupRounds: 1, ...config });
  const ids = Array.from({ length: format.numTeams }, (_, i) => `t${i + 1}`);
  return {
    teams: seedIntoGroups(ids, format.numGroups),
    format,
    numCourts,
    matchDurationMin: 30,
    startsAt: START,
  };
}

function bySlot(matches: ScheduledMatch[]) {
  const out = new Map<number, ScheduledMatch[]>();
  for (const m of matches) {
    const k = m.scheduledAt.getTime();
    out.set(k, [...(out.get(k) ?? []), m]);
  }
  return out;
}

describe("seedIntoGroups: snake draft over G groups", () => {
  it("2 groups: A B B A A B B A (v1's order)", () => {
    const teams = seedIntoGroups(["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"], 2);
    expect(teams.map((t) => t.groupLabel).join("")).toBe("ABBAABBA");
  });

  it("4 groups: A B C D D C B A …, so A holds seed 1 and D seed 4", () => {
    // deriveFormat pairs A–D and B–C on the premise that A is the top seed's
    // group and D the 4th's; this is what makes that 1 v 4, 2 v 3.
    const ids = Array.from({ length: 12 }, (_, i) => `s${i + 1}`);
    const teams = seedIntoGroups(ids, 4);
    expect(teams.map((t) => t.groupLabel).join("")).toBe("ABCDDCBAABCD");
    expect(teams.find((t) => t.id === "s1")!.groupLabel).toBe("A");
    expect(teams.find((t) => t.id === "s4")!.groupLabel).toBe("D");
  });

  it("every group gets the same number of teams", () => {
    for (const [n, g] of [[12, 2], [12, 4], [16, 4], [6, 2]]) {
      const teams = seedIntoGroups(Array.from({ length: n }, (_, i) => `s${i}`), g);
      const sizes = new Map<string, number>();
      for (const t of teams) sizes.set(t.groupLabel, (sizes.get(t.groupLabel) ?? 0) + 1);
      expect([...sizes.values()]).toEqual(Array(g).fill(n / g));
    }
  });
});

describe("roundRobinPairs", () => {
  it("produces n*(n-1)/2 pairs, never a team against itself", () => {
    const pairs = roundRobinPairs(["a", "b", "c", "d"]);
    expect(pairs).toHaveLength(6);
    pairs.forEach(([a, b]) => expect(a).not.toBe(b));
  });
});

describe("group stage", () => {
  it.each([
    [8, 2],
    [12, 2],
    [12, 4],
    [16, 4],
  ])("%i teams in %i groups: every pair in each group once, labelled and slotted", (numTeams, numGroups) => {
    const input = makeInput({ numTeams, numGroups });
    const matches = scheduleGroupStage(input);
    expect(matches).toHaveLength(input.format.groupMatches);
    for (const g of input.format.groups) {
      const inGroup = matches.filter((m) => m.groupLabel === g);
      const ids = new Set(input.teams.filter((t) => t.groupLabel === g).map((t) => t.id));
      expect(inGroup).toHaveLength((ids.size * (ids.size - 1)) / 2);
      for (const m of inGroup) {
        expect(ids.has(m.teamAId!)).toBe(true);
        expect(ids.has(m.teamBId!)).toBe(true);
        expect(m).toMatchObject({ stage: "group", tier: null, round: null, teamAFrom: null, teamBFrom: null });
      }
      // slot is 1-based and unique within the group (matches.slot, D20).
      expect(inGroup.map((m) => m.slot).sort((a, b) => a - b)).toEqual(
        inGroup.map((_, i) => i + 1),
      );
    }
  });

  it.each([1, 2, 3, 4])("no team plays twice in a slot, courts within range (%i courts)", (courts) => {
    for (const numGroups of [2, 4]) {
      const matches = scheduleGroupStage(makeInput({ numTeams: 12, numGroups }, courts));
      for (const slot of bySlot(matches).values()) {
        const playing = slot.flatMap((m) => [m.teamAId, m.teamBId]);
        expect(new Set(playing).size).toBe(playing.length);
        for (const m of slot) {
          expect(m.court).toBeGreaterThanOrEqual(1);
          expect(m.court).toBeLessThanOrEqual(courts);
        }
      }
    }
  });

  it("referees rest that slot, never two matches each, and load stays even", () => {
    const matches = scheduleGroupStage(makeInput({ numTeams: 8 }));
    for (const slot of bySlot(matches).values()) {
      const playing = new Set(slot.flatMap((m) => [m.teamAId, m.teamBId]));
      const refs = slot.map((m) => m.refereeTeamId);
      refs.forEach((r) => {
        expect(r).toBeTruthy();
        expect(playing.has(r!)).toBe(false);
      });
      expect(new Set(refs).size).toBe(refs.length);
    }
    const counts = new Map<string, number>();
    for (const m of matches) counts.set(m.refereeTeamId!, (counts.get(m.refereeTeamId!) ?? 0) + 1);
    expect(Math.max(...counts.values()) - Math.min(...counts.values())).toBeLessThanOrEqual(1);
  });

  it("double round-robin swaps orientation the second time through", () => {
    const matches = scheduleGroupStage(makeInput({ numTeams: 6, groupRounds: 2 }));
    const a = matches.filter((m) => m.groupLabel === "A");
    expect(a).toHaveLength(6);
    expect(new Set(a.map((m) => `${m.teamAId}v${m.teamBId}`)).size).toBe(6);
  });

  it("throws when a group doesn't have the format's group size", () => {
    const input = makeInput({ numTeams: 8 });
    expect(() => scheduleGroupStage({ ...input, teams: input.teams.slice(1) })).toThrow();
  });
});

describe("knockout shells come straight from deriveFormat", () => {
  it("2 × 4: positions and sources as D20 stores them", () => {
    const { knockoutMatches } = buildFullSchedule(makeInput({ numTeams: 8 }));
    const semi1 = knockoutMatches.find(
      (m) => m.tier === "gold" && m.round === "semifinal" && m.slot === 1,
    )!;
    expect(semi1).toMatchObject({
      stage: "knockout",
      groupLabel: null,
      teamAId: null,
      teamBId: null,
      teamAFrom: { type: "group_rank", group: "A", rank: 1 },
      teamBFrom: { type: "group_rank", group: "B", rank: 2 },
      refereeTeamId: null,
    });
    const silverFinal = knockoutMatches.find((m) => m.tier === "silver" && m.round === "final")!;
    expect(silverFinal.teamAFrom).toEqual({ type: "winner", tier: "silver", round: "semifinal", slot: 1 });
  });

  it("4 × 3: each tier's semis are A–D and B–C of its rank", () => {
    const { knockoutMatches } = buildFullSchedule(makeInput({ numTeams: 12, numGroups: 4 }));
    const bronze2 = knockoutMatches.find(
      (m) => m.tier === "bronze" && m.round === "semifinal" && m.slot === 2,
    )!;
    expect(bronze2.teamAFrom).toEqual({ type: "group_rank", group: "B", rank: 3 });
    expect(bronze2.teamBFrom).toEqual({ type: "group_rank", group: "C", rank: 3 });
  });

  it("everything fed only by the groups goes in the first wave, finals after", () => {
    // A 2-team tier's final (2 × 3's 5-6 game) depends only on standings, so
    // it must not wait for the gold semis — that would idle a court.
    for (const config of [{ numTeams: 6 }, { numTeams: 10 }, { numTeams: 12, numGroups: 4 }]) {
      const { groupMatches, knockoutMatches } = buildFullSchedule(makeInput(config, 8));
      const lastGroup = Math.max(...groupMatches.map((m) => m.scheduledAt.getTime()));
      const direct = knockoutMatches.filter(
        (m) => m.teamAFrom?.type === "group_rank" && m.teamBFrom?.type === "group_rank",
      );
      const dependent = knockoutMatches.filter((m) => !direct.includes(m));
      const firstWave = Math.max(...direct.map((m) => m.scheduledAt.getTime()));
      expect(Math.min(...direct.map((m) => m.scheduledAt.getTime()))).toBeGreaterThan(lastGroup);
      expect(Math.min(...dependent.map((m) => m.scheduledAt.getTime()))).toBeGreaterThan(firstWave);
    }
  });

  it("a wave with more matches than courts spills into later slots, tier order kept", () => {
    const { knockoutMatches } = buildFullSchedule(makeInput({ numTeams: 12, numGroups: 4 }, 2));
    const semis = knockoutMatches.filter((m) => m.round === "semifinal");
    expect(semis.map((m) => `${m.tier}${m.slot}@${m.court}`)).toEqual([
      "gold1@1", "gold2@2", "silver1@1", "silver2@2", "bronze1@1", "bronze2@2",
    ]);
    expect(new Set(semis.map((m) => m.scheduledAt.getTime())).size).toBe(3);
  });
});

describe("scheduler output matches what deriveFormat claims", () => {
  // The settings screen shows deriveFormat's numbers to an admin deciding
  // whether a format fits the court booking; if they and the scheduler ever
  // disagree, that screen lies at exactly the wrong moment. So check every
  // valid configuration rather than a sample.
  const OPTIONS: FormatConfig["tierOptions"][] = [
    [],
    [{ tier: "gold", third_place: false }],
    [{ tier: "silver", play: false }],
    [{ tier: "silver", third_place: false }, { tier: "bronze", play: false }],
    [{ tier: "bronze", third_place: false }],
  ];
  for (const numGroups of [2, 4]) {
    for (const numTeams of numGroups === 2 ? [4, 6, 8, 10, 12, 14, 16] : [8, 12, 16]) {
      for (const groupRounds of [1, 2]) {
        for (const tierOptions of OPTIONS) {
          it(`${numTeams}/${numGroups} × ${groupRounds} ${JSON.stringify(tierOptions)}`, () => {
            const input = makeInput({ numTeams, numGroups, groupRounds, tierOptions });
            const { format } = input;
            const { groupMatches, knockoutMatches } = buildFullSchedule(input);
            expect(groupMatches).toHaveLength(format.groupMatches);
            expect(knockoutMatches).toHaveLength(format.knockoutMatches);

            // Same positions and sources, one for one.
            const key = (m: { tier: string | null; round: string | null; slot: number }) =>
              `${m.tier}/${m.round}/${m.slot}`;
            const claimed = format.tiers.flatMap((t) => t.matches);
            expect(knockoutMatches.map(key).sort()).toEqual(claimed.map(key).sort());
            for (const spec of claimed) {
              const m = knockoutMatches.find((x) => key(x) === key(spec))!;
              expect(m.teamAFrom).toEqual(spec.teamA);
              expect(m.teamBFrom).toEqual(spec.teamB);
            }
            // matches_knockout_position is unique in the DB.
            expect(new Set(knockoutMatches.map(key)).size).toBe(knockoutMatches.length);
          });
        }
      }
    }
  }
});
