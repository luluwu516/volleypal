/**
 * Tournament scheduler for VolleyPal.
 *
 * Lays a `Format` (lib/tournamentFormat.ts — G groups, tiers by rank band)
 * out in time: a round-robin in every group, then each tier's knockout. What
 * the knockout contains, and where each slot's team comes from, is decided
 * by deriveFormat(); this file only decides when and on which court.
 *
 * Output uses the D20 match structure directly: stage / group_label / tier /
 * round / slot for the position, and team_a_from / team_b_from sources for
 * knockout slots that aren't known yet. No display text is produced here.
 *
 * Court & time assignment is greedy: at each timeslot we fill as many courts
 * as possible with matches whose teams are not already playing this slot and
 * who did not play the previous slot (rest constraint, best-effort).
 */

import {
  isFedByGroups,
  type Format,
  type KnockoutRound,
  type Source,
  type Tier,
} from "./tournamentFormat";

export interface SchedulerTeam {
  id: string;
  /** "A" … "D" — must be one of format.groups. */
  groupLabel: string;
}

export interface SchedulerInput {
  /** Exactly format.numTeams, format.groupSize in each group. */
  teams: SchedulerTeam[];
  format: Format;
  numCourts: number;
  matchDurationMin: number;
  /** When the first match starts. */
  startsAt: Date;
}

export interface ScheduledMatch {
  stage: "group" | "knockout";
  /** Group matches only. */
  groupLabel: string | null;
  /** Knockout matches only. */
  tier: Tier | null;
  round: KnockoutRound | null;
  /** 1-based within the group, or within (tier, round). */
  slot: number;
  teamAId: string | null;
  teamBId: string | null;
  /** Knockout matches: where each team will come from (D20). */
  teamAFrom: Source | null;
  teamBFrom: Source | null;
  court: number;
  scheduledAt: Date;
  /** Group matches: a resting team, or null when the slot has too few.
   *  Knockout matches: always null here; the team comes from refereeFrom. */
  refereeTeamId: string | null;
  /** Knockout matches: whose team referees (D13), filled in by autoFill like
   *  the teams. Null for group matches, and for a knockout match nobody
   *  could be planned for (shown as 「需要手動指派」). */
  refereeFrom: Source | null;
}

export interface ScheduledTournament {
  groupMatches: ScheduledMatch[];
  knockoutMatches: ScheduledMatch[];
}

/**
 * Snake-draft seeded teams into G groups: A B … G G … B A A B …
 *
 * With 2 groups that's v1's A B B A A B B A. With 4 it's A B C D D C B A, so
 * group A holds seed 1 and group D seed 4 — the premise of deriveFormat's
 * A–D / B–C crossover being seed 1 v 4 and 2 v 3. It also keeps same-element
 * sub-teams (土象 A / 土象 B, adjacent seeds) apart.
 */
export function seedIntoGroups(teamIdsBySeed: string[], numGroups: number): SchedulerTeam[] {
  const labels = ["A", "B", "C", "D"].slice(0, numGroups);
  return teamIdsBySeed.map((id, i) => {
    const row = Math.floor(i / numGroups);
    const pos = i % numGroups;
    return { id, groupLabel: labels[row % 2 === 0 ? pos : numGroups - 1 - pos] };
  });
}

/**
 * Single round-robin: returns the list of [teamA, teamB] pairs.
 * For n=4 teams this is 6 matches. Order is deterministic.
 */
export function roundRobinPairs<T>(teams: T[]): Array<[T, T]> {
  const pairs: Array<[T, T]> = [];
  for (let i = 0; i < teams.length; i++) {
    for (let j = i + 1; j < teams.length; j++) {
      pairs.push([teams[i], teams[j]]);
    }
  }
  return pairs;
}

interface PendingGroupMatch {
  groupLabel: string;
  slot: number;
  teamAId: string;
  teamBId: string;
}

/**
 * Greedy timeslot/court assignment. Avoids same team on two courts at once
 * and tries to avoid back-to-back matches when possible.
 */
function assignCourtsAndTimes(
  matches: PendingGroupMatch[],
  numCourts: number,
  matchDurationMin: number,
  startsAt: Date,
): ScheduledMatch[] {
  if (numCourts < 1) throw new Error("numCourts must be >= 1");
  const remaining = [...matches];
  const out: ScheduledMatch[] = [];
  let lastSlotTeams = new Set<string>();
  let slot = 0;

  while (remaining.length > 0) {
    const slotTeams = new Set<string>();
    const slotPicks: PendingGroupMatch[] = [];

    // Prefer matches with no team that played last slot
    const preferred = remaining.filter(
      (m) => !lastSlotTeams.has(m.teamAId) && !lastSlotTeams.has(m.teamBId),
    );
    const fallback = remaining.filter((m) => !preferred.includes(m));

    for (const queue of [preferred, fallback]) {
      for (const m of queue) {
        if (slotPicks.length >= numCourts) break;
        if (slotTeams.has(m.teamAId) || slotTeams.has(m.teamBId)) continue;
        slotPicks.push(m);
        slotTeams.add(m.teamAId);
        slotTeams.add(m.teamBId);
      }
      if (slotPicks.length >= numCourts) break;
    }

    if (slotPicks.length === 0) {
      // Could not place any match this slot (shouldn't happen but safety)
      throw new Error("scheduler: deadlock — could not place any match");
    }

    slotPicks.forEach((m, courtIdx) => {
      out.push({
        stage: "group",
        groupLabel: m.groupLabel,
        tier: null,
        round: null,
        slot: m.slot,
        teamAId: m.teamAId,
        teamBId: m.teamBId,
        teamAFrom: null,
        teamBFrom: null,
        court: courtIdx + 1,
        scheduledAt: new Date(startsAt.getTime() + slot * matchDurationMin * 60_000),
        refereeTeamId: null,
        refereeFrom: null,
      });
      remaining.splice(remaining.indexOf(m), 1);
    });
    lastSlotTeams = slotTeams;
    slot++;
  }
  return out;
}

/**
 * Assign a referee team to each match by rotating through teams that aren't
 * playing in the current time slot.
 *
 * Ordering (first key wins):
 *   1. Fewest ref assignments so far — evens out total refereeing load so
 *      one team doesn't end up doing 3× what another does over the group
 *      stage. (In a 12-match / 6-slot / 2-court schedule that's 12 ref
 *      shifts spread across 8 teams — 1-2 shifts each when balanced.)
 *   2. Didn't ref last slot — spread the work in time, not just count.
 *   3. Didn't play last slot — resting teams get a real rest.
 *
 * Mutates the input array (sets refereeTeamId). If there aren't enough
 * resting teams in a slot, some matches are left with refereeTeamId = null.
 */
export function assignGroupRefs(
  matches: ScheduledMatch[],
  allTeamIds: string[],
): ScheduledMatch[] {
  const bySlot = new Map<number, ScheduledMatch[]>();
  for (const m of matches) {
    const k = m.scheduledAt.getTime();
    bySlot.set(k, [...(bySlot.get(k) ?? []), m]);
  }

  const sortedSlots = [...bySlot.entries()].sort(([a], [b]) => a - b);
  const refCount = new Map<string, number>();
  for (const id of allTeamIds) refCount.set(id, 0);
  let lastSlotPlaying = new Set<string>();
  let lastSlotRefs = new Set<string>();

  for (const [, slotMatches] of sortedSlots) {
    const playing = new Set<string>();
    for (const m of slotMatches) {
      if (m.teamAId) playing.add(m.teamAId);
      if (m.teamBId) playing.add(m.teamBId);
    }
    const resting = allTeamIds.filter((id) => !playing.has(id));

    // Tier: didn't-ref-last (2) + didn't-play-last (1). Higher = fresher.
    const tier = (id: string) =>
      (lastSlotRefs.has(id) ? 0 : 2) + (lastSlotPlaying.has(id) ? 0 : 1);
    const pool = [...resting].sort((a, b) => {
      const rc = (refCount.get(a) ?? 0) - (refCount.get(b) ?? 0);
      if (rc !== 0) return rc;
      return tier(b) - tier(a);
    });

    const used = new Set<string>();
    for (const m of slotMatches) {
      const ref = pool.find((id) => !used.has(id));
      if (ref) {
        m.refereeTeamId = ref;
        used.add(ref);
        refCount.set(ref, (refCount.get(ref) ?? 0) + 1);
      } else {
        m.refereeTeamId = null;
      }
    }
    lastSlotPlaying = playing;
    lastSlotRefs = used;
  }
  return matches;
}

export function scheduleGroupStage(input: SchedulerInput): ScheduledMatch[] {
  const { groups, groupSize, groupRounds, numTeams } = input.format;
  const pending: PendingGroupMatch[] = [];
  // Group by group, as v1 did with A then B. The greedy assignment's rest
  // preference already rotates groups across courts, and keeping the order
  // keeps 2-group schedules identical to v1's.
  for (const label of groups) {
    const members = input.teams.filter((t) => t.groupLabel === label);
    if (members.length !== groupSize) {
      throw new Error(
        `scheduler: ${numTeams} teams in ${groups.length} groups means ${groupSize} per group, group ${label} has ${members.length}`,
      );
    }
    let slot = 1;
    for (let round = 0; round < groupRounds; round++) {
      for (const [a, b] of roundRobinPairs(members)) {
        // Second time through, swap who is listed first. Nothing downstream
        // depends on the order, but it keeps the 對戰表 from showing the same
        // fixture twice in the same orientation, which reads like a bug.
        const [home, away] = round % 2 === 0 ? [a, b] : [b, a];
        pending.push({ groupLabel: label, slot: slot++, teamAId: home.id, teamBId: away.id });
      }
    }
  }
  if (pending.length === 0) return [];
  const scheduled = assignCourtsAndTimes(
    pending,
    input.numCourts,
    input.matchDurationMin,
    input.startsAt,
  );
  return assignGroupRefs(
    scheduled,
    input.teams.map((t) => t.id),
  );
}

/**
 * Knockout shells: every match deriveFormat() lists, with no teams yet —
 * only their sources. lib/autoFillKnockout.ts fills them as results come in.
 *
 * Two waves: first everything fed only by the group standings (every tier's
 * semis, and a 2-team tier's single final), then everything that waits on a
 * semi. The 2-team final belongs in the first wave: making it wait for the
 * gold semis would idle a court and push the finals back a slot. Within a
 * wave matches go in tier order (gold first), so gold gets court 1; a wave
 * with more matches than courts spills into further slots.
 */
export function buildKnockoutShells(
  format: Format,
  startsAt: Date,
  matchDurationMin: number,
  numCourts: number,
): ScheduledMatch[] {
  const specs = format.tiers.flatMap((t) => t.matches);
  const waves = [specs.filter(isFedByGroups), specs.filter((m) => !isFedByGroups(m))];

  const out: ScheduledMatch[] = [];
  let slot = 0;
  for (const wave of waves) {
    for (let i = 0; i < wave.length; i += numCourts) {
      wave.slice(i, i + numCourts).forEach((spec, court) => {
        out.push({
          stage: "knockout",
          groupLabel: null,
          tier: spec.tier,
          round: spec.round,
          slot: spec.slot,
          teamAId: null,
          teamBId: null,
          teamAFrom: spec.teamA,
          teamBFrom: spec.teamB,
          court: court + 1,
          scheduledAt: new Date(startsAt.getTime() + slot * matchDurationMin * 60_000),
          refereeTeamId: null,
          refereeFrom: null,
        });
      });
      slot++;
    }
  }
  return planKnockoutReferees(out, format);
}

const sourceKey = (s: Source): string =>
  s.type === "group_rank" ? `${s.group}#${s.rank}` : `${s.type}:${s.tier}/${s.round}/${s.slot}`;
const positionKey = (m: { tier: Tier | null; round: KnockoutRound | null; slot: number }) =>
  `${m.tier}/${m.round}/${m.slot}`;

/**
 * D13: plan every knockout match's referee at generation time, as a source
 * (`refereeFrom`) that autoFill resolves exactly like a team slot. Replaces
 * v1's "the loser referees the next match", which in a three-tier final
 * round hands the whistle to a team that is itself on court.
 *
 * The real team behind a source isn't known yet, so every check is made
 * against what it COULD be:
 *   - a winner/loser source is usable only for a match after the one it
 *     comes from;
 *   - busy(source) = every slot the team could still be playing in: the
 *     matches it feeds, and recursively whatever their winner and loser
 *     play. A candidate busy in the match's own slot is never used;
 *   - two referees in the same slot must not possibly be the same team
 *     (their sets of possible group_rank origins are disjoint).
 * Conservative on purpose: a referee that might clash is worse than none.
 *
 * Preference, first key wins:
 *   0. a team that has knockout matches — teams with none (a tier set not to
 *      play, ranks below bronze) referee only as a last resort, the
 *      organizer's call: they may have gone home after the group stage;
 *   1. same tier as the match;
 *   2. didn't referee the previous slot;
 *   3. doesn't (possibly) play the next slot;
 *   then fewest referee shifts so far, a loser over a winner over a group
 *   rank (a loser is out of contention), and source order for determinism.
 * Nobody valid → null, and the admin schedule shows 「需要手動指派」.
 */
export function planKnockoutReferees(matches: ScheduledMatch[], format: Format): ScheduledMatch[] {
  const knockout = matches.filter((m) => m.stage === "knockout");
  const byPos = new Map(knockout.map((m) => [positionKey(m), m]));
  const time = (m: ScheduledMatch) => m.scheduledAt.getTime();

  const fed = new Map<string, ScheduledMatch[]>();
  for (const m of knockout) {
    for (const s of [m.teamAFrom, m.teamBFrom]) {
      if (s) fed.set(sourceKey(s), [...(fed.get(sourceKey(s)) ?? []), m]);
    }
  }

  const busyMemo = new Map<string, Set<number>>();
  const busy = (s: Source): Set<number> => {
    const k = sourceKey(s);
    const hit = busyMemo.get(k);
    if (hit) return hit;
    const out = new Set<number>();
    busyMemo.set(k, out);
    for (const m of fed.get(k) ?? []) {
      out.add(time(m));
      if (!m.tier || !m.round) continue;
      for (const type of ["winner", "loser"] as const) {
        for (const t of busy({ type, tier: m.tier, round: m.round, slot: m.slot })) out.add(t);
      }
    }
    return out;
  };

  const possMemo = new Map<string, Set<string>>();
  const poss = (s: Source | null): Set<string> => {
    if (!s) return new Set();
    const k = sourceKey(s);
    const hit = possMemo.get(k);
    if (hit) return hit;
    let out: Set<string>;
    if (s.type === "group_rank") out = new Set([k]);
    else {
      const m = byPos.get(positionKey(s));
      out = new Set([...poss(m?.teamAFrom ?? null), ...poss(m?.teamBFrom ?? null)]);
    }
    possMemo.set(k, out);
    return out;
  };
  const overlaps = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x));

  const tierOf = (s: Source): Tier | null => {
    if (s.type !== "group_rank") return s.tier;
    return format.tiers.find((t) => s.rank >= t.ranks[0] && s.rank <= t.ranks[1])?.tier ?? null;
  };

  const candidates: Source[] = [];
  for (const group of format.groups) {
    for (let rank = 1; rank <= format.groupSize; rank++) candidates.push({ type: "group_rank", group, rank });
  }
  for (const m of knockout) {
    if (!m.tier || !m.round) continue;
    candidates.push({ type: "loser", tier: m.tier, round: m.round, slot: m.slot });
    candidates.push({ type: "winner", tier: m.tier, round: m.round, slot: m.slot });
  }
  const kindRank = { loser: 0, winner: 1, group_rank: 2 } as const;

  const slotTimes = [...new Set(knockout.map(time))].sort((a, b) => a - b);
  const load = new Map<string, number>();
  let prevRefs = new Set<string>();

  for (const [i, t] of slotTimes.entries()) {
    const next = slotTimes[i + 1];
    const taken = new Set<string>();
    const usable = (c: Source) => {
      if (c.type !== "group_rank") {
        const src = byPos.get(positionKey(c));
        if (!src || time(src) >= t) return false;
      }
      if (busy(c).has(t)) return false;
      return !overlaps(poss(c), taken);
    };
    // Matches that have same-tier options choose first, fewest options first;
    // otherwise a gold final with no gold team free (court 1, so first) takes
    // the one silver team the silver final next to it needed.
    const sameTierCount = (m: ScheduledMatch) =>
      candidates.filter((c) => usable(c) && fed.has(sourceKey(c)) && tierOf(c) === m.tier).length;
    const slotMatches = knockout
      .filter((m) => time(m) === t)
      .map((m) => ({ m, n: sameTierCount(m) }))
      .sort((a, b) => (a.n === 0 ? 1 : 0) - (b.n === 0 ? 1 : 0) || (a.n === 0 ? 0 : a.n - b.n))
      .map((x) => x.m);

    for (const m of slotMatches) {
      const options = candidates.filter(usable);
      const score = (c: Source) => [
        fed.has(sourceKey(c)) ? 0 : 1,
        tierOf(c) === m.tier ? 0 : 1,
        overlaps(poss(c), prevRefs) ? 1 : 0,
        next !== undefined && busy(c).has(next) ? 1 : 0,
        load.get(sourceKey(c)) ?? 0,
        kindRank[c.type],
      ];
      // Lexicographic; ties keep the earlier candidate.
      const lt = (a: number[], b: number[]) => {
        const j = a.findIndex((v, k) => v !== b[k]);
        return j >= 0 && a[j] < b[j];
      };
      let best: Source | null = null;
      let bestScore: number[] = [];
      for (const c of options) {
        const sc = score(c);
        if (best === null || lt(sc, bestScore)) {
          best = c;
          bestScore = sc;
        }
      }
      m.refereeFrom = best;
      if (best) {
        for (const x of poss(best)) taken.add(x);
        load.set(sourceKey(best), (load.get(sourceKey(best)) ?? 0) + 1);
      }
    }
    prevRefs = taken;
  }
  return matches;
}

export function buildFullSchedule(input: SchedulerInput): ScheduledTournament {
  const groupMatches = scheduleGroupStage(input);
  const lastGroupTime = groupMatches.reduce(
    (max, m) => (m.scheduledAt > max ? m.scheduledAt : max),
    groupMatches[0]?.scheduledAt ?? input.startsAt,
  );
  const knockoutStart = new Date(lastGroupTime.getTime() + input.matchDurationMin * 60_000);
  const knockoutMatches = buildKnockoutShells(
    input.format,
    knockoutStart,
    input.matchDurationMin,
    input.numCourts,
  );
  return { groupMatches, knockoutMatches };
}

/** Shown when a schedule with a live or finished match is regenerated. */
export const SCHEDULE_STARTED_MESSAGE =
  "已有比賽開打或結束，不能重新產生賽程。要調整請用取消／還原單場比賽、改裁判、指派隊伍";
