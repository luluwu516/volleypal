import { describe, it, expect } from "vitest";
import { buildFullSchedule, seedIntoGroups, type ScheduledMatch } from "../lib/scheduler";
import { deriveFormat, type FormatConfig, type Source } from "../lib/tournamentFormat";
import { planKnockoutFills, type FillMatch } from "../lib/autoFillKnockout";

function schedule(config: Partial<FormatConfig> & { numTeams: number }, numCourts: number) {
  const format = deriveFormat({ numGroups: 2, groupRounds: 1, ...config });
  const teams = seedIntoGroups(
    Array.from({ length: format.numTeams }, (_, i) => `t${i + 1}`),
    format.numGroups,
  );
  const s = buildFullSchedule({
    teams,
    format,
    numCourts,
    matchDurationMin: 30,
    startsAt: new Date("2027-05-15T09:00:00-07:00"),
  });
  return { format, teams, ...s };
}

const key = (m: { tier: string | null; round: string | null; slot: number }) => `${m.tier}/${m.round}/${m.slot}`;
const srcKey = (s: Source) =>
  s.type === "group_rank" ? `${s.group}${s.rank}` : `${s.type}:${s.tier}/${s.round}/${s.slot}`;

const OPTIONS: FormatConfig["tierOptions"][] = [
  [],
  [{ tier: "gold", third_place: false }],
  [{ tier: "silver", play: false }],
  [{ tier: "silver", third_place: false }, { tier: "bronze", play: false }],
  [{ tier: "bronze", third_place: false }],
];
const CONFIGS: Array<Partial<FormatConfig> & { numTeams: number }> = [];
for (const numTeams of [4, 6, 8, 10, 12, 14, 16]) for (const tierOptions of OPTIONS) CONFIGS.push({ numTeams, tierOptions });
for (const numTeams of [8, 12, 16]) for (const tierOptions of OPTIONS) CONFIGS.push({ numTeams, numGroups: 4, tierOptions });

/**
 * Play a schedule out with real team ids, the way the app does: results come
 * in, autoFill fills teams and referees. `pick` decides each winner.
 */
function playOut(
  s: ReturnType<typeof schedule>,
  pick: (m: FillMatch, i: number) => "a" | "b",
): FillMatch[] {
  const all: ScheduledMatch[] = [...s.groupMatches, ...s.knockoutMatches];
  const rows: FillMatch[] = all.map((m, i) => ({
    id: `m${i}`,
    stage: m.stage,
    group_label: m.groupLabel,
    tier: m.tier,
    round: m.round,
    slot: m.slot,
    status: "finished",
    team_a_id: m.teamAId,
    team_b_id: m.teamBId,
    team_a_from: m.teamAFrom,
    team_b_from: m.teamBFrom,
    referee_team_id: m.refereeTeamId,
    referee_from: m.refereeFrom,
    winner_team_id: null,
  }));
  for (const r of rows) if (r.stage === "knockout") r.status = "pending";
  // Standings: each group's teams in seeding order (a fixed but arbitrary result).
  const standings: Record<string, string[]> = {};
  for (const t of s.teams) (standings[t.groupLabel] ??= []).push(t.id);
  let i = 0;
  for (let pass = 0; pass < 10; pass++) {
    for (const u of planKnockoutFills(rows, standings)) Object.assign(rows.find((r) => r.id === u.id)!, u);
    const playable = rows.filter((r) => r.stage === "knockout" && r.status === "pending" && r.team_a_id && r.team_b_id);
    if (playable.length === 0) break;
    for (const r of playable) {
      r.status = "finished";
      r.winner_team_id = pick(r, i++) === "a" ? r.team_a_id : r.team_b_id;
    }
  }
  return rows;
}

describe("D13: knockout referees are planned at generation time", () => {
  for (const config of CONFIGS) {
    for (const numCourts of [1, 2, 3]) {
      it(`${JSON.stringify(config)} on ${numCourts} courts: no referee clashes with its own matches`, () => {
        const s = schedule(config, numCourts);
        const ko = s.knockoutMatches;
        const time = (k: string) => ko.find((m) => key(m) === k)!.scheduledAt.getTime();

        // Structure: a winner/loser referee is only known after that match.
        for (const m of ko) {
          const ref = m.refereeFrom;
          if (ref && ref.type !== "group_rank") {
            expect(time(`${ref.tier}/${ref.round}/${ref.slot}`)).toBeLessThan(m.scheduledAt.getTime());
          }
          // A match never referees itself.
          if (ref) {
            expect([m.teamAFrom, m.teamBFrom].map((x) => x && srcKey(x))).not.toContain(srcKey(ref));
          }
        }

        // Actual teams, under several different sets of results.
        const patterns: Array<(m: FillMatch, i: number) => "a" | "b"> = [
          () => "a",
          () => "b",
          (_m, i) => (i % 2 ? "a" : "b"),
          (_m, i) => ((i * 7) % 3 ? "b" : "a"),
        ];
        for (const pick of patterns) {
          const rows = playOut(s, pick);
          const knockout = rows.filter((r) => r.stage === "knockout");
          const bySlot = new Map<number, FillMatch[]>();
          for (const r of knockout) {
            const t = time(key(r));
            bySlot.set(t, [...(bySlot.get(t) ?? []), r]);
          }
          for (const slot of bySlot.values()) {
            const playing = new Set(slot.flatMap((r) => [r.team_a_id, r.team_b_id]));
            const refs = slot.map((r) => r.referee_team_id).filter((x): x is string => !!x);
            for (const ref of refs) expect(playing.has(ref), "referee is playing this slot").toBe(false);
            expect(new Set(refs).size, "one team refereeing two matches at once").toBe(refs.length);
          }
          // Every planned referee was actually filled.
          for (const r of knockout) {
            if (r.referee_from) expect(r.referee_team_id, `${key(r)} planned but not filled`).toBeTruthy();
          }
        }
      });
    }
  }
});

describe("D13 priorities", () => {
  const tierOf = (s: Source, format: ReturnType<typeof deriveFormat>) =>
    s.type === "group_rank"
      ? format.tiers.find((t) => t.entrants.some((e) => e.group === s.group && e.rank === s.rank))?.tier
      : s.tier;

  it("same tier first: on one court, a gold semi loser referees the gold final", () => {
    const s = schedule({ numTeams: 8 }, 1);
    const final = s.knockoutMatches.find((m) => m.tier === "gold" && m.round === "final")!;
    expect(final.refereeFrom).toMatchObject({ type: "loser", tier: "gold", round: "semifinal" });
  });

  it("teams with no knockout match are only a last resort", () => {
    // 2 × 6, silver not played, 2 courts: the gold semis can be refereed by
    // bronze teams (they play later), so the idle silver teams aren't used.
    const s = schedule({ numTeams: 12, tierOptions: [{ tier: "silver", play: false }] }, 2);
    for (const m of s.knockoutMatches.filter((m) => m.tier === "gold" && m.round === "semifinal")) {
      expect(m.refereeFrom).not.toBeNull();
      expect(tierOf(m.refereeFrom!, s.format)).not.toBe("silver");
    }
  });

  it("…but they are used when nothing else fits", () => {
    // 2 × 4, silver not played, 2 courts: both gold semis run at once, so all
    // four gold teams are on court. Only the idle silver teams are free.
    const s = schedule({ numTeams: 8, tierOptions: [{ tier: "silver", play: false }] }, 2);
    for (const m of s.knockoutMatches.filter((m) => m.round === "semifinal")) {
      expect(m.refereeFrom?.type).toBe("group_rank");
      expect(tierOf(m.refereeFrom!, s.format)).toBe("silver");
    }
  });

  it("left blank when nobody is free", () => {
    // 4 teams, 2 courts: both semis at once, every team on court.
    const s = schedule({ numTeams: 4 }, 2);
    for (const m of s.knockoutMatches.filter((m) => m.round === "semifinal")) {
      expect(m.refereeFrom).toBeNull();
      expect(m.refereeTeamId).toBeNull();
    }
  });

  it("prefers a team that didn't referee the previous slot", () => {
    // 2 × 4 on 1 court: six slots in a row. No team referees two in a row
    // when another same-tier choice exists; check it never happens at all here.
    const s = schedule({ numTeams: 8 }, 1);
    const rows = playOut(s, () => "a");
    const ko = rows.filter((r) => r.stage === "knockout");
    const ordered = s.knockoutMatches.map((m) => ko.find((r) => key(r) === key(m))!);
    for (let i = 1; i < ordered.length; i++) {
      if (ordered[i].referee_team_id) {
        expect(ordered[i].referee_team_id).not.toBe(ordered[i - 1].referee_team_id);
      }
    }
  });
});
