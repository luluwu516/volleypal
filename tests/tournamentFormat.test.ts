import { describe, it, expect } from "vitest";
import {
  teamCountOptions,
  clampTeamCount,
  clampGroupRounds,
  isValidTeamCount,
  minSlotCount,
  estimateDayEnd,
  LATE_FINISH_MIN,
  refereeCoverage,
  maxConcurrentMatches,
  MIN_TEAMS,
  MAX_TEAMS,
  teamCountSupported,
  MIXED_COUNTERPART,
  FIXED_EIGHT_STRATEGIES,
  deriveFormat,
  TierOptionsSchema,
  SourceSchema,
  formatOfTournament,
  type Format,
  type TierOption,
  type Source,
} from "../lib/tournamentFormat";
import { buildFullSchedule, seedIntoGroups } from "../lib/scheduler";
import type { GroupingStrategy } from "../lib/db/types";

function scheduleFor(format: Format, numCourts: number) {
  return buildFullSchedule({
    teams: seedIntoGroups(
      Array.from({ length: format.numTeams }, (_, i) => `t${i + 1}`),
      format.numGroups,
    ),
    format,
    numCourts,
    matchDurationMin: 30,
    startsAt: new Date("2026-06-01T09:00:00-07:00"),
  });
}

const GROUP_COUNTS = [2, 4] as const;

describe("team count validation", () => {
  it("accepts even counts in range and nothing else", () => {
    expect(isValidTeamCount(8)).toBe(true);
    expect(isValidTeamCount(7)).toBe(false);
    expect(isValidTeamCount(MIN_TEAMS - 2)).toBe(false);
    expect(isValidTeamCount(MAX_TEAMS + 2)).toBe(false);
    expect(isValidTeamCount(8.5)).toBe(false);
  });

  it("clamps junk to something schedulable", () => {
    // These come off a DB column that may predate the setting, so the clamps
    // stand in for a row that simply has no answer yet.
    expect(clampTeamCount(null)).toBe(8);
    expect(clampTeamCount(undefined)).toBe(8);
    expect(clampTeamCount(7)).toBe(8);
    expect(clampTeamCount(1)).toBe(MIN_TEAMS);
    expect(clampTeamCount(999)).toBe(MAX_TEAMS);
    expect(isValidTeamCount(clampTeamCount(NaN))).toBe(true);
    expect(clampGroupRounds(null)).toBe(1);
    expect(clampGroupRounds(9)).toBe(2);
    expect(clampGroupRounds(0)).toBe(1);
  });
});

describe("minSlotCount", () => {
  it("never promises fewer slots than the schedule actually uses", () => {
    // Documented as a floor — the group stage's rest constraint can add a
    // slot — so the one thing it must never do is overstate how early the
    // event finishes.
    for (const numGroups of GROUP_COUNTS) {
      for (const numTeams of teamCountOptions(numGroups)) {
        for (const numCourts of [1, 2, 3]) {
          const format = deriveFormat({ numTeams, numGroups, groupRounds: 1 });
          const { groupMatches, knockoutMatches } = scheduleFor(format, numCourts);
          const slots = new Set(
            [...groupMatches, ...knockoutMatches].map((m) => m.scheduledAt.getTime()),
          );
          expect(
            minSlotCount(format, numCourts),
            `${numTeams} teams / ${numGroups} groups on ${numCourts} courts`,
          ).toBeLessThanOrEqual(slots.size);
        }
      }
    }
  });

  it("needs fewer slots as courts are added", () => {
    const format = deriveFormat({ numTeams: 8, numGroups: 2, groupRounds: 1 });
    expect(minSlotCount(format, 1)).toBeGreaterThan(minSlotCount(format, 2));
  });
});

describe("refereeCoverage", () => {
  it("matches what the scheduler can actually staff", () => {
    // A slot puts 2 teams per match on the floor and needs one more per match
    // to referee. Checked against the scheduler's own output rather than
    // restated, because the warning this drives is the only thing standing
    // between an admin and discovering at the venue that a third court left
    // matches unrefereed.
    for (const numGroups of GROUP_COUNTS) {
      for (const numTeams of teamCountOptions(numGroups)) {
        for (const numCourts of [1, 2, 3, 4]) {
          const format = deriveFormat({ numTeams, numGroups, groupRounds: 1 });
          const { groupMatches } = scheduleFor(format, numCourts);
          const unrefereed = groupMatches.filter((m) => !m.refereeTeamId).length;
          const { ok } = refereeCoverage(numTeams, numCourts, numGroups);
          expect(
            unrefereed === 0,
            `${numTeams} teams / ${numGroups} groups on ${numCourts} courts: ${unrefereed} unrefereed, predicted ok=${ok}`,
          ).toBe(ok);
        }
      }
    }
  });

  it("reports the thresholds both ways round", () => {
    // 8 teams on 3 courts is the case that bites: it looks like a free
    // speed-up and needs a 9th team.
    expect(refereeCoverage(8, 3).ok).toBe(false);
    expect(refereeCoverage(8, 3).minTeams).toBe(9);
    expect(refereeCoverage(8, 2).ok).toBe(true);
    expect(refereeCoverage(8, 2).maxCourts).toBe(2);
    expect(refereeCoverage(10, 3).ok).toBe(true);
    expect(refereeCoverage(12, 4).ok).toBe(true);
    expect(refereeCoverage(10, 4).ok).toBe(false);
  });

  it("a group of 3 can't fill a third court, so it isn't warned about", () => {
    // A first cut used a flat numTeams >= 3 * numCourts, which cried wolf
    // here: groups of 3 manage one match each per slot, so a third court
    // stays empty and the two resting teams cover both matches.
    expect(maxConcurrentMatches(6, 3)).toBe(2);
    expect(refereeCoverage(6, 3).ok).toBe(true);
    expect(refereeCoverage(6, 9).ok).toBe(true);
    // Groups of 4 genuinely can run three at once, hence the shortfall.
    expect(maxConcurrentMatches(8, 3)).toBe(3);
  });
});

describe("grouping strategy vs team count", () => {
  const ALL: GroupingStrategy[] = [
    "zodiac_together",
    "zodiac_mixed",
    "mbti_together",
    "mbti_mixed",
  ];

  it("只有 *_together 被綁在 8 隊", () => {
    for (const n of teamCountOptions()) {
      expect(teamCountSupported("zodiac_together", n)).toBe(n === 8);
      expect(teamCountSupported("mbti_together", n)).toBe(n === 8);
      expect(teamCountSupported("zodiac_mixed", n)).toBe(true);
      expect(teamCountSupported("mbti_mixed", n)).toBe(true);
    }
  });

  it("the fallback a resize picks always supports that size", () => {
    // The settings screen switches strategy automatically when a resize rules
    // the current one out. If a counterpart could itself be unsupported the
    // switch would just move the failure, so this is the invariant that makes
    // the auto-switch safe rather than merely convenient.
    for (const strategy of ALL) {
      for (const n of teamCountOptions()) {
        expect(
          teamCountSupported(MIXED_COUNTERPART[strategy], n),
          `${strategy} → ${MIXED_COUNTERPART[strategy]} at ${n} teams`,
        ).toBe(true);
      }
    }
  });

  it("the fallback keeps the attribute and is a no-op for mixed", () => {
    // Switching 同星座象 → 打散各星座象 keeps grouping by zodiac and only
    // changes whether teammates share an element; jumping to MBTI would
    // silently discard what the admin actually chose.
    expect(MIXED_COUNTERPART.zodiac_together).toBe("zodiac_mixed");
    expect(MIXED_COUNTERPART.mbti_together).toBe("mbti_mixed");
    expect(MIXED_COUNTERPART.zodiac_mixed).toBe("zodiac_mixed");
    expect(MIXED_COUNTERPART.mbti_mixed).toBe("mbti_mixed");
  });

  it("FIXED_EIGHT_STRATEGIES and teamCountSupported agree", () => {
    for (const strategy of ALL) {
      expect(teamCountSupported(strategy, 6)).toBe(
        !FIXED_EIGHT_STRATEGIES.includes(strategy),
      );
    }
  });
});

// ============================================================================
// v2: G groups, tiers by rank band, per-tier options (D11, D12, D19, D20)
// ============================================================================

const gr = (group: string, rank: number): Source => ({ type: "group_rank", group, rank });

function tierOf(f: Format, tier: string) {
  const t = f.tiers.find((x) => x.tier === tier);
  if (!t) throw new Error(`no ${tier} tier`);
  return t;
}
function match(f: Format, tier: string, round: string, slot: number) {
  const m = tierOf(f, tier).matches.find((x) => x.round === round && x.slot === slot);
  if (!m) throw new Error(`no ${tier} ${round} ${slot}`);
  return m;
}

describe("D12: tiers are the same rank band of every group", () => {
  // The four examples CLAUDE.md D12 spells out, one test each.
  it("2 groups × 6: gold 1–2, silver 3–4, bronze 5–6", () => {
    const f = deriveFormat({ numTeams: 12, numGroups: 2, groupRounds: 1 });
    expect(f.groups).toEqual(["A", "B"]);
    expect(f.tiers.map((t) => [t.tier, t.ranks, t.places, t.size])).toEqual([
      ["gold", [1, 2], [1, 4], 4],
      ["silver", [3, 4], [5, 8], 4],
      ["bronze", [5, 6], [9, 12], 4],
    ]);
    expect(f.unbracketed).toBeNull();
  });

  it("4 groups × 3: gold = every group's #1, silver #2, bronze #3", () => {
    const f = deriveFormat({ numTeams: 12, numGroups: 4, groupRounds: 1 });
    expect(f.groups).toEqual(["A", "B", "C", "D"]);
    expect(tierOf(f, "gold").entrants).toEqual([gr("A", 1), gr("B", 1), gr("C", 1), gr("D", 1)]);
    expect(tierOf(f, "silver").entrants).toEqual([gr("A", 2), gr("B", 2), gr("C", 2), gr("D", 2)]);
    expect(tierOf(f, "bronze").entrants).toEqual([gr("A", 3), gr("B", 3), gr("C", 3), gr("D", 3)]);
    expect(f.tiers.map((t) => t.places)).toEqual([[1, 4], [5, 8], [9, 12]]);
    expect(f.unbracketed).toBeNull();
  });

  it("2 groups × 4: gold and silver, no bronze (= v1 SoCal)", () => {
    const f = deriveFormat({ numTeams: 8, numGroups: 2, groupRounds: 1 });
    expect(f.tiers.map((t) => t.tier)).toEqual(["gold", "silver"]);
    expect(f.tiers.every((t) => t.size === 4)).toBe(true);
  });

  it("2 groups × 3: gold of 4, the two #3s play one match for 5–6 (= v1 6 teams)", () => {
    const f = deriveFormat({ numTeams: 6, numGroups: 2, groupRounds: 1 });
    const silver = tierOf(f, "silver");
    expect(silver.size).toBe(2);
    expect(silver.places).toEqual([5, 6]);
    expect(silver.matches).toEqual([
      { tier: "silver", round: "final", slot: 1, teamA: gr("A", 3), teamB: gr("B", 3) },
    ]);
  });

  it("a leftover single rank in 2 groups is a 2-team tier at any size", () => {
    const f = deriveFormat({ numTeams: 10, numGroups: 2, groupRounds: 1 });
    expect(tierOf(f, "bronze")).toMatchObject({ size: 2, ranks: [5, 5], places: [9, 10] });
  });
});

describe("beyond bronze: placed on group record, no knockout", () => {
  it.each([
    [14, 2, [7, 7], [13, 14]],
    [16, 2, [7, 8], [13, 16]],
    [16, 4, [4, 4], [13, 16]],
  ])("%i teams in %i groups", (numTeams, numGroups, ranks, places) => {
    const f = deriveFormat({ numTeams, numGroups, groupRounds: 1 });
    expect(f.tiers).toHaveLength(3);
    expect(f.unbracketed).toEqual({ ranks, places });
  });
});

describe("crossover pairings", () => {
  it("2 groups: A top vs B bottom of the band, and the reverse (v1's A1–B2, B1–A2)", () => {
    const f = deriveFormat({ numTeams: 8, numGroups: 2, groupRounds: 1 });
    expect(match(f, "gold", "semifinal", 1)).toMatchObject({ teamA: gr("A", 1), teamB: gr("B", 2) });
    expect(match(f, "gold", "semifinal", 2)).toMatchObject({ teamA: gr("B", 1), teamB: gr("A", 2) });
    expect(match(f, "silver", "semifinal", 1)).toMatchObject({ teamA: gr("A", 3), teamB: gr("B", 4) });
    expect(match(f, "silver", "semifinal", 2)).toMatchObject({ teamA: gr("B", 3), teamB: gr("A", 4) });
  });

  it("4 groups: A–D and B–C, seeds 1 v 4 and 2 v 3 under snake seeding", () => {
    const f = deriveFormat({ numTeams: 12, numGroups: 4, groupRounds: 1 });
    for (const [tier, rank] of [["gold", 1], ["silver", 2], ["bronze", 3]] as const) {
      expect(match(f, tier, "semifinal", 1)).toMatchObject({ teamA: gr("A", rank), teamB: gr("D", rank) });
      expect(match(f, tier, "semifinal", 2)).toMatchObject({ teamA: gr("B", rank), teamB: gr("C", rank) });
    }
  });

  it("final takes the semi winners, third place the losers, within the tier", () => {
    const f = deriveFormat({ numTeams: 12, numGroups: 4, groupRounds: 1 });
    const src = (type: "winner" | "loser", slot: number): Source => ({
      type, tier: "silver", round: "semifinal", slot,
    });
    expect(match(f, "silver", "final", 1)).toMatchObject({ teamA: src("winner", 1), teamB: src("winner", 2) });
    expect(match(f, "silver", "third_place", 1)).toMatchObject({ teamA: src("loser", 1), teamB: src("loser", 2) });
  });
});

describe("D19: per-tier options", () => {
  it("defaults: every tier played, with a third-place match", () => {
    const f = deriveFormat({ numTeams: 12, numGroups: 2, groupRounds: 1 });
    expect(f.tiers.map((t) => [t.played, t.thirdPlace, t.matches.length])).toEqual([
      [true, true, 4],
      [true, true, 4],
      [true, true, 4],
    ]);
    expect(f.knockoutMatches).toBe(12);
  });

  it("a tier not played keeps its places but has no matches; tiers below still play", () => {
    const f = deriveFormat({
      numTeams: 12, numGroups: 2, groupRounds: 1,
      tierOptions: [{ tier: "silver", play: false }],
    });
    expect(tierOf(f, "silver")).toMatchObject({ played: false, places: [5, 8], matches: [] });
    expect(tierOf(f, "bronze").played).toBe(true);
    expect(f.knockoutMatches).toBe(8);
  });

  it("third_place: false drops only that tier's third-place match", () => {
    const f = deriveFormat({
      numTeams: 12, numGroups: 4, groupRounds: 1,
      tierOptions: [{ tier: "bronze", third_place: false }],
    });
    expect(tierOf(f, "bronze").matches.map((m) => m.round)).toEqual(["semifinal", "semifinal", "final"]);
    expect(tierOf(f, "gold").thirdPlace).toBe(true);
    expect(f.knockoutMatches).toBe(11);
  });

  it("gold is always played; its play option is ignored", () => {
    const f = deriveFormat({
      numTeams: 8, numGroups: 2, groupRounds: 1,
      tierOptions: [{ tier: "gold", play: false, third_place: false }],
    });
    expect(tierOf(f, "gold")).toMatchObject({ played: true, thirdPlace: false });
    expect(tierOf(f, "gold").matches).toHaveLength(3);
  });

  it("a 2-team tier has no third place to drop", () => {
    const f = deriveFormat({
      numTeams: 6, numGroups: 2, groupRounds: 1,
      tierOptions: [{ tier: "silver", third_place: false }],
    });
    expect(tierOf(f, "silver")).toMatchObject({ thirdPlace: false, played: true });
    expect(tierOf(f, "silver").matches).toHaveLength(1);
  });

  it("options for a tier the format doesn't have are ignored", () => {
    const f = deriveFormat({
      numTeams: 8, numGroups: 2, groupRounds: 1,
      tierOptions: [{ tier: "bronze", play: false }],
    });
    expect(f.tiers.map((t) => t.tier)).toEqual(["gold", "silver"]);
  });

  it("TierOptionsSchema accepts the stored shape and rejects junk", () => {
    expect(TierOptionsSchema.safeParse([]).success).toBe(true);
    expect(
      TierOptionsSchema.safeParse([{ tier: "silver", play: true, third_place: false }]).success,
    ).toBe(true);
    expect(TierOptionsSchema.safeParse([{ tier: "iron", play: true }]).success).toBe(false);
    expect(TierOptionsSchema.safeParse({ tier: "silver" }).success).toBe(false);
    // Two entries for one tier would make "which one wins" a hidden rule.
    expect(
      TierOptionsSchema.safeParse([{ tier: "silver", play: true }, { tier: "silver", play: false }]).success,
    ).toBe(false);
  });
});

describe("v2 match counts", () => {
  it("group stage: G × C(S, 2) × rounds", () => {
    expect(deriveFormat({ numTeams: 12, numGroups: 4, groupRounds: 1 }).groupMatches).toBe(12);
    expect(deriveFormat({ numTeams: 12, numGroups: 2, groupRounds: 1 }).groupMatches).toBe(30);
    expect(deriveFormat({ numTeams: 8, numGroups: 4, groupRounds: 2 }).groupMatches).toBe(8);
  });

});

describe("v2 invariants over every valid configuration", () => {
  const OPTION_SETS: TierOption[][] = [
    [],
    [{ tier: "gold", third_place: false }],
    [{ tier: "silver", play: false }],
    [{ tier: "silver", third_place: false }, { tier: "bronze", play: false }],
    [{ tier: "bronze", third_place: false }],
  ];
  for (const numGroups of [2, 4] as const) {
    for (const numTeams of teamCountOptions(numGroups)) {
      for (const groupRounds of [1, 2]) {
        for (const tierOptions of OPTION_SETS) {
          it(`${numTeams} teams / ${numGroups} groups × ${groupRounds} ${JSON.stringify(tierOptions)}`, () => {
            const f = deriveFormat({ numTeams, numGroups, groupRounds, tierOptions });
            expect(f.groupSize * numGroups).toBe(numTeams);

            // Every group position lands in exactly one tier or the
            // unbracketed tail, and places run 1..N without gaps.
            const seen: string[] = [];
            let nextPlace = 1;
            let nextRank = 1;
            for (const t of f.tiers) {
              expect(t.ranks[0]).toBe(nextRank);
              expect(t.places[0]).toBe(nextPlace);
              expect(t.places[1] - t.places[0] + 1).toBe(t.size);
              expect(t.entrants).toHaveLength(t.size);
              for (const e of t.entrants) seen.push(`${e.group}${e.rank}`);
              nextRank = t.ranks[1] + 1;
              nextPlace = t.places[1] + 1;
            }
            if (f.unbracketed) {
              expect(f.unbracketed.ranks[0]).toBe(nextRank);
              expect(f.unbracketed.places[0]).toBe(nextPlace);
              for (const g of f.groups)
                for (let r = f.unbracketed.ranks[0]; r <= f.unbracketed.ranks[1]; r++) seen.push(`${g}${r}`);
              nextPlace = f.unbracketed.places[1] + 1;
            }
            expect(nextPlace - 1).toBe(numTeams);
            expect(new Set(seen).size).toBe(numTeams);
            expect(seen).toHaveLength(numTeams);

            // Each played tier's group_rank slots are exactly its entrants,
            // and winner/loser sources point at a semi of the same tier.
            const all = f.tiers.flatMap((t) => t.matches);
            const keys = all.map((m) => `${m.tier}/${m.round}/${m.slot}`);
            expect(new Set(keys).size).toBe(keys.length);
            for (const t of f.tiers) {
              if (!t.played) {
                expect(t.matches).toEqual([]);
                continue;
              }
              const fromGroups = t.matches
                .flatMap((m) => [m.teamA, m.teamB])
                .filter((s) => s.type === "group_rank")
                .map((s) => JSON.stringify(s))
                .sort();
              expect(fromGroups).toEqual(t.entrants.map((s) => JSON.stringify(s)).sort());
              for (const m of t.matches) {
                for (const s of [m.teamA, m.teamB]) {
                  if (s.type === "group_rank") continue;
                  expect(s.tier).toBe(t.tier);
                  expect(keys).toContain(`${s.tier}/${s.round}/${s.slot}`);
                  expect(s.round).toBe("semifinal");
                }
              }
            }
            expect(f.knockoutMatches).toBe(all.length);
            expect(f.totalMatches).toBe(f.groupMatches + f.knockoutMatches);
          });
        }
      }
    }
  }
});

describe("v2 team counts per group count", () => {
  it("offers only counts that split into equal groups of at least 2", () => {
    expect(teamCountOptions(2)).toEqual([4, 6, 8, 10, 12, 14, 16]);
    expect(teamCountOptions(4)).toEqual([8, 12, 16]);
    expect(isValidTeamCount(10, 4)).toBe(false);
    expect(isValidTeamCount(12, 4)).toBe(true);
    expect(isValidTeamCount(4, 4)).toBe(false);
  });

  it("clamps to the nearest valid count for the group count", () => {
    expect(clampTeamCount(10, 4)).toBe(12);
    expect(clampTeamCount(9, 4)).toBe(8);
    expect(clampTeamCount(4, 4)).toBe(8);
    expect(clampTeamCount(null, 4)).toBe(8);
    expect(clampTeamCount(999, 4)).toBe(16);
  });

  it("deriveFormat refuses a count the groups can't split", () => {
    expect(() => deriveFormat({ numTeams: 10, numGroups: 4, groupRounds: 1 })).toThrow();
  });
});

describe("v2 concurrency with G groups", () => {
  it("each group of S runs at most floor(S / 2) matches at once", () => {
    // 4 groups of 3: one match per group per slot.
    expect(maxConcurrentMatches(12, 8, 4)).toBe(4);
    expect(maxConcurrentMatches(12, 2, 4)).toBe(2);
    // 2 groups of 6: three per group.
    expect(maxConcurrentMatches(12, 8, 2)).toBe(6);
    expect(refereeCoverage(12, 3, 4).ok).toBe(true);
    expect(refereeCoverage(12, 4, 4).ok).toBe(true);
  });
});

describe("SourceSchema (D20 jsonb)", () => {
  it("accepts the three source shapes and rejects junk", () => {
    const ok: Source[] = [
      { type: "group_rank", group: "D", rank: 3 },
      { type: "winner", tier: "gold", round: "semifinal", slot: 2 },
      { type: "loser", tier: "bronze", round: "semifinal", slot: 1 },
    ];
    for (const s of ok) expect(SourceSchema.safeParse(s).success).toBe(true);
    expect(SourceSchema.safeParse({ type: "group_rank", group: "E", rank: 1 }).success).toBe(false);
    expect(SourceSchema.safeParse({ type: "winner", tier: "iron", round: "final", slot: 1 }).success).toBe(false);
    expect(SourceSchema.safeParse("A 組 #1").success).toBe(false);
  });
});

describe("formatOfTournament", () => {
  it("derives from a row, defaulting what a fresh row may lack", () => {
    const f = formatOfTournament({ num_teams: 12, num_groups: 4, group_rounds: 1, tier_options: [] });
    expect(f?.tiers.map((t) => t.tier)).toEqual(["gold", "silver", "bronze"]);
    expect(formatOfTournament({ num_teams: null, num_groups: null, group_rounds: null, tier_options: null })?.numTeams).toBe(8);
  });
  it("returns null instead of throwing for settings that make no format", () => {
    expect(formatOfTournament({ num_teams: 10, num_groups: 4, group_rounds: 1, tier_options: [] })).toBeNull();
    expect(formatOfTournament({ num_teams: 8, num_groups: 2, group_rounds: 1, tier_options: [{ tier: "iron" }] })).toBeNull();
  });
});

describe("estimateDayEnd (D11)", () => {
  it("start + slots × match length", () => {
    const f = deriveFormat({ numTeams: 8, numGroups: 2, groupRounds: 1 });
    const slots = minSlotCount(f, 2);
    const e = estimateDayEnd(f, 2, 30, "09:00");
    expect(e.slots).toBe(slots);
    expect(e.endMin).toBe(9 * 60 + slots * 30);
    expect(e.label).toBe(`${String(Math.floor(e.endMin / 60)).padStart(2, "0")}:${String(e.endMin % 60).padStart(2, "0")}`);
    expect(e.late).toBe(false);
  });

  it("D11's own example: 12 teams, 30 min — 2 × 6 on 2 courts runs late, 4 × 3 doesn't", () => {
    const twoGroups = estimateDayEnd(deriveFormat({ numTeams: 12, numGroups: 2, groupRounds: 1 }), 2, 30, "09:00");
    const fourGroups = estimateDayEnd(deriveFormat({ numTeams: 12, numGroups: 4, groupRounds: 1 }), 2, 30, "09:00");
    expect(twoGroups.endMin).toBeGreaterThan(LATE_FINISH_MIN);
    expect(twoGroups.late).toBe(true);
    expect(fourGroups.endMin).toBeLessThanOrEqual(LATE_FINISH_MIN);
    expect(fourGroups.late).toBe(false);
  });

  it("accepts HH:MM:SS as Postgres returns it, and defaults to 09:00", () => {
    const f = deriveFormat({ numTeams: 8, numGroups: 2, groupRounds: 1 });
    expect(estimateDayEnd(f, 2, 30, "08:30:00").endMin).toBe(estimateDayEnd(f, 2, 30, "09:00").endMin - 30);
    expect(estimateDayEnd(f, 2, 30, null).endMin).toBe(estimateDayEnd(f, 2, 30, "09:00").endMin);
  });

  it("past midnight says so", () => {
    const f = deriveFormat({ numTeams: 16, numGroups: 2, groupRounds: 2 });
    const e = estimateDayEnd(f, 1, 60, "09:00");
    expect(e.endMin).toBeGreaterThan(24 * 60);
    expect(e.label).toMatch(/^隔天 \d\d:\d\d$/);
  });
});
