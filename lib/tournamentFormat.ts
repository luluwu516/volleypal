/**
 * Derives the shape of a tournament from its settings (D11, D12, D19).
 *
 * This started life as an enum of named formats ("8 teams, groups of 4, gold
 * and silver"), which was wrong twice over. Team count is a NUMBER, so
 * enumerating it means a new enum value and a migration every time a roster
 * is a different size. And "only play the gold bracket" isn't a format at all
 * — it's switching an optional placement match off.
 *
 * So the settings are numbers and switches — team count, group count, how
 * many times each group plays itself, per-tier options — and the whole
 * bracket is derived from them by deriveFormat() below. Keep it that way:
 * a new kind of tournament should be a new number, not a new branch.
 */

import { z } from "zod";
import type { GroupingStrategy } from "./db/types";

export const MIN_TEAMS = 4;
export const MAX_TEAMS = 16;

/**
 * Grouping strategies that can only ever produce 8 teams.
 *
 * The `*_together` strategies bucket the roster into the 4 zodiac elements
 * (or 4 MBTI temperaments) and split each bucket in half, so the count is
 * 4 × 2 by construction. Asking one for 6 teams would mean abandoning the one
 * property it exists for — that teammates share an attribute — so there is no
 * sensible 6-team version of it, only a different strategy.
 */
export const FIXED_EIGHT_STRATEGIES: readonly GroupingStrategy[] = [
  "zodiac_together",
  "mbti_together",
];

/** The strategy to fall back to when the team count rules one out. */
export const MIXED_COUNTERPART: Record<GroupingStrategy, GroupingStrategy> = {
  zodiac_together: "zodiac_mixed",
  mbti_together: "mbti_mixed",
  zodiac_mixed: "zodiac_mixed",
  mbti_mixed: "mbti_mixed",
};

/** Whether a strategy can produce this many teams. */
export function teamCountSupported(
  strategy: GroupingStrategy,
  teamCount: number,
): boolean {
  return FIXED_EIGHT_STRATEGIES.includes(strategy)
    ? teamCount === 8
    : teamCount >= 2;
}

/** Smallest team count for G groups: groups of at least 2, and MIN_TEAMS. */
function minTeamsFor(numGroups: number): number {
  return Math.max(MIN_TEAMS, 2 * numGroups);
}

/**
 * In range and splits into equal groups of at least 2. Mirrors the
 * tournaments_num_teams_check constraint. numGroups defaults to v1's 2.
 */
export function isValidTeamCount(n: number, numGroups = 2): boolean {
  return (
    Number.isInteger(n) &&
    n >= minTeamsFor(numGroups) &&
    n <= MAX_TEAMS &&
    n % numGroups === 0
  );
}

/** Every valid count for this many groups — what the settings picker offers. */
export function teamCountOptions(numGroups = 2): number[] {
  const out: number[] = [];
  for (let n = minTeamsFor(numGroups); n <= MAX_TEAMS; n += numGroups) out.push(n);
  return out;
}

/** The nearest valid count for this many groups; 8 when there's no answer. */
export function clampTeamCount(n: number | null | undefined, numGroups = 2): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return 8;
  const multiple = Math.round(n / numGroups) * numGroups;
  return Math.min(Math.max(multiple, minTeamsFor(numGroups)), MAX_TEAMS);
}

export function clampGroupRounds(n: number | null | undefined): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return 1;
  return Math.min(Math.max(Math.round(n), 1), 2);
}

/**
 * How many matches a single slot can really hold.
 *
 * Not simply `numCourts`: group matches are within a group, and a group of g
 * can only have floor(g / 2) of its teams paired up at once, so two groups
 * cap a slot at 2 × floor(g / 2) however many courts are free. That's why 6
 * teams never fill a third court — groups of 3 manage one match each per slot
 * — and why a naive 3 × numCourts rule over-warns there.
 */
export function maxConcurrentMatches(
  numTeams: number,
  numCourts: number,
  numGroups = 2,
): number {
  const groupSize = clampTeamCount(numTeams, numGroups) / numGroups;
  return Math.min(Math.max(1, numCourts), numGroups * Math.floor(groupSize / 2));
}

/**
 * Whether every group match can be handed a referee drawn from a team that is
 * resting that slot.
 *
 * A slot running k matches has 2k teams on court and needs k more to referee
 * them, so it needs 3k teams in total. With G groups of g, k is capped at
 * G × floor(g / 2) the same way. Below that the arithmetic doesn't
 * close and `assignGroupRefs` leaves the leftover matches with no referee at
 * all — worth saying out loud on the settings screen, because adding a third
 * court to an 8-team tournament looks like a free speed-up and isn't: it
 * wants a 9th team, and in exchange for the unreferreed matches it saves one
 * slot out of six.
 */
export function refereeCoverage(
  numTeams: number,
  numCourts: number,
  numGroups = 2,
): {
  ok: boolean;
  /** Matches that will actually run at once, which may be under numCourts. */
  concurrent: number;
  playing: number;
  resting: number;
  minTeams: number;
  /** Most courts this many teams can keep refereed. */
  maxCourts: number;
} {
  const teams = clampTeamCount(numTeams, numGroups);
  const concurrent = maxConcurrentMatches(teams, numCourts, numGroups);
  const playing = concurrent * 2;
  const resting = teams - playing;

  let maxCourts = 1;
  for (let c = 1; c <= 8; c++) {
    const k = maxConcurrentMatches(teams, c, numGroups);
    if (teams - 2 * k >= k) maxCourts = c;
  }

  return {
    ok: resting >= concurrent,
    concurrent,
    playing,
    resting,
    minTeams: 3 * concurrent,
    maxCourts,
  };
}

/**
 * Wall-clock slots the schedule needs, assuming every court stays busy. A
 * floor rather than a promise — the group scheduler also enforces a rest
 * constraint, which can leave a court idle in a slot.
 *
 * Group slots are bounded by concurrency, not just courts: a group of g can
 * only have floor(g / 2) matches going at once. The knockout runs in two
 * waves, as the scheduler lays it out: every match fed only by the group
 * standings (all semis, and a 2-team tier's single final), then every match
 * that waits on a semi.
 */
export function minSlotCount(format: Format, numCourts: number): number {
  const courts = Math.max(1, numCourts);
  const perSlot = maxConcurrentMatches(format.numTeams, courts, format.numGroups);
  const groupSlots = Math.ceil(format.groupMatches / perSlot);
  const knockout = format.tiers.flatMap((t) => t.matches);
  const firstWave = knockout.filter(isFedByGroups).length;
  const secondWave = knockout.length - firstWave;
  return groupSlots + Math.ceil(firstWave / courts) + Math.ceil(secondWave / courts);
}

/**
 * A finish after this, in minutes after midnight, is flagged on the settings
 * page. D11: a match day usually runs 9:00 to 17:00–18:00, so 18:00 is where
 * the organizer should start cutting (fewer groups' matches, a tier's
 * third-place match, …).
 */
export const LATE_FINISH_MIN = 18 * 60;

/**
 * D11's estimated end: the first match's start plus minSlotCount slots of
 * one match length each. An estimate — no breaks, no overruns.
 *
 * @param startTime "HH:MM" or Postgres's "HH:MM:SS"; null = 09:00
 */
export function estimateDayEnd(
  format: Format,
  numCourts: number,
  matchDurationMin: number,
  startTime: string | null,
): { slots: number; endMin: number; label: string; late: boolean } {
  const m = /^(\d{1,2}):(\d{2})/.exec(startTime ?? "");
  const startMin = m ? Number(m[1]) * 60 + Number(m[2]) : 9 * 60;
  const slots = minSlotCount(format, numCourts);
  const endMin = startMin + slots * matchDurationMin;
  const hhmm = `${String(Math.floor(endMin / 60) % 24).padStart(2, "0")}:${String(endMin % 60).padStart(2, "0")}`;
  return {
    slots,
    endMin,
    label: endMin >= 24 * 60 ? `隔天 ${hhmm}` : hhmm,
    late: endMin > LATE_FINISH_MIN,
  };
}

/** Both teams come from the group standings: playable as soon as groups end. */
export function isFedByGroups(m: Pick<KnockoutMatchSpec, "teamA" | "teamB">): boolean {
  return m.teamA.type === "group_rank" && m.teamB.type === "group_rank";
}

// ============================================================================
// v2: G groups, tiers by rank band, per-tier options (D11, D12, D19, D20)
// ============================================================================
//
// One rule, no enumerated formats:
//
//   Each tier takes the same band of ranks from every group, sized so the
//   tier has 4 teams: 4 / G ranks per group (2 groups → 2 ranks, 4 groups →
//   1). A band cut short by the bottom of the group — possible only with 2
//   groups of odd size — is a 2-team tier that plays one match.
//
//   2 × 6 → gold 1–2, silver 3–4, bronze 5–6
//   4 × 3 → gold #1s, silver #2s, bronze #3s
//   2 × 4 → gold, silver (v1's 8 teams)
//   2 × 3 → gold of 4, then the two #3s for 5–6 (v1's 6 teams)
//
// There are three tiers (match_tier is gold/silver/bronze). Anything below
// bronze — only 14 or 16 teams — is placed on group record, as v1 placed
// 5th and below when it had no lower bracket.
//
// v1's format (two groups, gold plus a lower bracket, three skip_* switches)
// is exactly the 2-group, ≤ 2-tier case of this.

export const TIERS = ["gold", "silver", "bronze"] as const;
export type Tier = (typeof TIERS)[number];
export type KnockoutRound = "semifinal" | "final" | "third_place";


/** One element of tournaments.tier_options (D19), as stored. */
export const TierOptionSchema = z.object({
  tier: z.enum(TIERS),
  play: z.boolean().optional(),
  third_place: z.boolean().optional(),
});
export type TierOption = z.infer<typeof TierOptionSchema>;

/** The whole tier_options column. One entry per tier at most, so which
 *  entry applies is never a hidden rule. */
export const TierOptionsSchema = z
  .array(TierOptionSchema)
  .refine((a) => new Set(a.map((o) => o.tier)).size === a.length, {
    message: "each tier may appear once",
  });

/**
 * Where a match slot's team comes from. The same shape as matches.team_a_from
 * / team_b_from / referee_from (D20), so the scheduler can store these as is.
 */
export type Source =
  | { type: "group_rank"; group: string; rank: number }
  | { type: "winner" | "loser"; tier: Tier; round: KnockoutRound; slot: number };

export const KNOCKOUT_ROUNDS = ["semifinal", "final", "third_place"] as const;

/** Validates a team_a_from / team_b_from / referee_from value read back from
 *  the DB, whose own check only looks at "type". */
export const SourceSchema: z.ZodType<Source> = z.union([
  z.object({
    type: z.literal("group_rank"),
    group: z.enum(["A", "B", "C", "D"]),
    rank: z.number().int().min(1),
  }),
  z.object({
    type: z.enum(["winner", "loser"]),
    tier: z.enum(TIERS),
    round: z.enum(KNOCKOUT_ROUNDS),
    slot: z.number().int().min(1),
  }),
]);

export interface KnockoutMatchSpec {
  tier: Tier;
  round: KnockoutRound;
  /** 1-based within (tier, round). */
  slot: number;
  teamA: Source;
  teamB: Source;
}

export interface TierFormat {
  tier: Tier;
  /** Group ranks in this tier's band, inclusive: [3, 4] = every group's #3–#4. */
  ranks: [number, number];
  /** Final places it decides, inclusive: [5, 8]. */
  places: [number, number];
  size: 2 | 4;
  /** Every group_rank slot of the tier, group by group, rank by rank. */
  entrants: Extract<Source, { type: "group_rank" }>[];
  /** False: placed on group record instead (D19). Gold is always played. */
  played: boolean;
  /** Whether the third-place match is played. Always false for a 2-team tier. */
  thirdPlace: boolean;
  /** Empty when not played. */
  matches: KnockoutMatchSpec[];
}

export interface FormatConfig {
  numTeams: number;
  numGroups: number;
  groupRounds: number;
  /** tournaments.tier_options. Tiers not listed: played, with third place. */
  tierOptions?: TierOption[];
}

export interface Format {
  numTeams: number;
  numGroups: number;
  /** "A", "B", … — matches.group_label. */
  groups: string[];
  groupSize: number;
  groupRounds: number;
  tiers: TierFormat[];
  /** Ranks below the last tier, placed on group record. Null when none. */
  unbracketed: { ranks: [number, number]; places: [number, number] } | null;
  groupMatches: number;
  knockoutMatches: number;
  totalMatches: number;
}

const GROUP_LABELS = ["A", "B", "C", "D"];

/**
 * The whole format, derived from the settings. Throws on a team count the
 * groups can't split — the settings form and the DB check both prevent that,
 * so reaching here with one is a bug, not something to quietly round.
 */
export function deriveFormat(c: FormatConfig): Format {
  const { numTeams, numGroups } = c;
  if (!(numGroups === 2 || numGroups === 4) || !isValidTeamCount(numTeams, numGroups)) {
    throw new Error(`invalid format: ${numTeams} teams in ${numGroups} groups`);
  }
  const groupRounds = clampGroupRounds(c.groupRounds);
  const groupSize = numTeams / numGroups;
  const groups = GROUP_LABELS.slice(0, numGroups);
  const band = 4 / numGroups;
  const option = (t: Tier) => c.tierOptions?.find((o) => o.tier === t);

  const tiers: TierFormat[] = [];
  let rank = 1;
  for (const tier of TIERS) {
    if (rank > groupSize) break;
    const last = Math.min(rank + band - 1, groupSize);
    const size = ((last - rank + 1) * numGroups) as 2 | 4;
    const placeFrom = (rank - 1) * numGroups + 1;
    const opt = option(tier);
    const played = tier === "gold" || opt?.play !== false;
    const thirdPlace = played && size === 4 && opt?.third_place !== false;

    const entrants: TierFormat["entrants"] = [];
    for (const group of groups) {
      for (let r = rank; r <= last; r++) entrants.push({ type: "group_rank", group, rank: r });
    }

    tiers.push({
      tier,
      ranks: [rank, last],
      places: [placeFrom, placeFrom + size - 1],
      size,
      entrants,
      played,
      thirdPlace,
      matches: played ? tierMatches(tier, groups, rank, last, thirdPlace) : [],
    });
    rank = last + 1;
  }

  const unbracketed: Format["unbracketed"] =
    rank <= groupSize
      ? { ranks: [rank, groupSize], places: [(rank - 1) * numGroups + 1, numTeams] }
      : null;

  const groupMatches = ((numGroups * groupSize * (groupSize - 1)) / 2) * groupRounds;
  const knockoutMatches = tiers.reduce((n, t) => n + t.matches.length, 0);
  return {
    numTeams,
    numGroups,
    groups,
    groupSize,
    groupRounds,
    tiers,
    unbracketed,
    groupMatches,
    knockoutMatches,
    totalMatches: groupMatches + knockoutMatches,
  };
}

/**
 * A tier's matches.
 *
 * 2-team tier: one final between the two groups.
 *
 * 4-team tier, crossover semis: semi i pairs group i's top rank of the band
 * with group (G − 1 − i)'s bottom rank. With 2 groups that's A1–B2 and
 * B1–A2 (v1's crossover); with 4 groups, where top = bottom, A1–D1 and
 * B1–C1 — under snake seeding A–D is seed 1 v 4 and B–C is 2 v 3. Then the
 * final takes the semi winners and the third-place match the losers.
 */
function tierMatches(
  tier: Tier,
  groups: string[],
  top: number,
  bottom: number,
  thirdPlace: boolean,
): KnockoutMatchSpec[] {
  const gr = (group: string, rank: number): Source => ({ type: "group_rank", group, rank });
  const G = groups.length;
  if (top === bottom && G === 2) {
    return [{ tier, round: "final", slot: 1, teamA: gr(groups[0], top), teamB: gr(groups[1], top) }];
  }
  const semi = (i: number): KnockoutMatchSpec => ({
    tier,
    round: "semifinal",
    slot: i + 1,
    teamA: gr(groups[i], top),
    teamB: gr(groups[G - 1 - i], bottom),
  });
  const from = (type: "winner" | "loser", slot: number): Source => ({
    type,
    tier,
    round: "semifinal",
    slot,
  });
  const out = [
    semi(0),
    semi(1),
    { tier, round: "final" as const, slot: 1, teamA: from("winner", 1), teamB: from("winner", 2) },
  ];
  if (thirdPlace) {
    out.push({ tier, round: "third_place", slot: 1, teamA: from("loser", 1), teamB: from("loser", 2) });
  }
  return out;
}

/**
 * The format a tournaments row describes, or null if its settings don't make
 * one (a team count the groups can't split, malformed tier_options). For
 * pages, which should say so rather than crash; the generate route checks
 * each part itself to give a specific error.
 */
export function formatOfTournament(row: {
  num_teams: number | null;
  num_groups: number | null;
  group_rounds: number | null;
  tier_options: unknown;
}): Format | null {
  const options = TierOptionsSchema.safeParse(row.tier_options ?? []);
  if (!options.success) return null;
  try {
    return deriveFormat({
      numTeams: row.num_teams ?? 8,
      numGroups: row.num_groups ?? 2,
      groupRounds: row.group_rounds ?? 1,
      tierOptions: options.data,
    });
  } catch {
    return null;
  }
}
