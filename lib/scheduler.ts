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
   *  Knockout matches: always null here — see the generate route. */
  refereeTeamId: string | null;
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
        });
      });
      slot++;
    }
  }
  return out;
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
