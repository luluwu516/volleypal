/**
 * Team building for individual mode: one engine for every strategy
 * (lib/classifiers: a classifier × a mode).
 *
 *   together  each category gets a share of the teams in proportion to its
 *             players (largest remainder, D15), and fills them with a snake
 *             draft on skill. A category too small for a team of its own
 *             (D23: AB blood) is spread over the others.
 *   mixed     every category is spread across all teams.
 *   balanced  no categories (D14): skill, gender and position only.
 *
 * Then, in every mode:
 *   - players the classifier can't place (missing data, D23) go in last, onto
 *     the smallest teams, and are noted on their team (teamNote);
 *   - team sizes are evened out: within 2 for together (D15), within 1
 *     otherwise. Fill-ins move first, so categories stay intact when possible;
 *   - same-category swaps cut gender / position / skill imbalance;
 *   - the per-team foreign cap (D8, team scope) is a hard constraint: an
 *     impossible cap is refused up front, and a cap the swaps can't meet is
 *     an error, never a team over the limit.
 *
 * Pure: the caller passes a RNG (shuffle first, so regenerating gives
 * different teams) and gets teams back.
 */

import type { BloodType, GroupingStrategy, MbtiTypeCode } from "./db/types";
import { strategyParts, type ClassifiablePlayer, type Classifier } from "./classifiers";

export type Position = "setter" | "outside" | "middle" | "opposite" | "libero" | "any";
export type Gender = "male" | "female" | "other";

export interface Player {
  id: string;
  name: string;
  /** null when not given. */
  birthday: Date | null;
  gender?: Gender;
  position: Position;
  skill: number;
  mbti?: MbtiTypeCode;
  bloodType?: BloodType;
  /** Default true, as in registrations.is_taiwanese. */
  isTaiwanese?: boolean;
}

export interface BuiltTeam {
  members: Player[];
  /** together: the category this team was allotted. Otherwise null. */
  home: string | null;
}

export interface BuildOptions {
  teamCount: number;
  /** D8 team scope: at most this many non-Taiwanese players per team. */
  maxForeignPerTeam?: number | null;
  /** Defaults to Math.random. */
  random?: () => number;
}

/** A roster that can't be split as asked; the message is for the organizer. */
export class TeamBuildError extends Error {}

// -------- Balance / imbalance --------

/** Rating scale for Player.skill — mirrors the registrations.skill_level check. */
export const SKILL_MIN = 1;
export const SKILL_MAX = 10;

// Skill deviation is measured as a fraction of the rating scale so the gender
// and position weights in `imbalance` stay calibrated if the scale changes.
// The divisor puts a team sitting at the far end of the scale at skillDev ≈ 4,
// which is what the ×16 gender weight was tuned against on the original 1–5
// scale — so widening 1–5 → 1–10 doesn't quietly demote gender balance.
const SKILL_DEV_NORM = (SKILL_MAX - SKILL_MIN) / 4;

/**
 * Mean skill across a roster — the value each team's own mean should approach.
 * A roster whose ratings cluster high has no reason to be pulled toward a
 * number nobody was actually rated.
 */
export function meanSkill(players: Player[]): number {
  if (players.length === 0) return (SKILL_MIN + SKILL_MAX) / 2;
  return players.reduce((sum, p) => sum + p.skill, 0) / players.length;
}

/**
 * "Imbalance" of a single team = sum of squared deviations of gender ratio,
 * position distribution, and skill mean from team-internal expectations.
 * Lower is better. Used as a heuristic, not an exact metric.
 */
export function imbalance(
  members: Player[],
  idealSkill: number = (SKILL_MIN + SKILL_MAX) / 2,
): number {
  if (members.length === 0) return 0;
  let male = 0;
  const positionCounts: Record<Position, number> = {
    setter: 0,
    outside: 0,
    middle: 0,
    opposite: 0,
    libero: 0,
    any: 0,
  };
  let skillSum = 0;
  for (const m of members) {
    if (m.gender === "male") male++;
    positionCounts[m.position]++;
    skillSum += m.skill;
  }
  const n = members.length;
  const skillDev = ((skillSum / n - idealSkill) / SKILL_DEV_NORM) ** 2;
  // Gender balance outranks skill balance by design: an even split is what
  // players notice on court, while a small skill gap between teams is not.
  // Raw genderRatio² tops out at 0.25, so ×16 is what buys it that priority.
  // For a team of 8, 4M/4F → 5M/3F costs as much as letting the team's mean
  // drift 1.13 off the roster mean — keep that ordering if either weight is
  // retuned (see the "ranks gender balance above skill balance" test).
  const genderDev = (male / n - 0.5) ** 2 * 16;
  let positionDev = 0;
  for (const c of Object.values(positionCounts)) positionDev += (c / n - 1 / 6) ** 2;
  return skillDev + genderDev + positionDev;
}

// -------- Allocation --------

/**
 * Largest remainder (Hamilton): split `teamCount` teams among categories in
 * proportion to `counts`. D15: 32/28/22/18 players over 10 teams → 3/3/2/2.
 * A category never gets more teams than it has players; one whose share
 * rounds to zero gets none and its players join other teams.
 *
 * With fewer classified players than teams (blood type is optional, and
 * most may not know theirs) every category gets one team per player and the
 * result sums to less than `teamCount`: the remaining teams belong to no
 * category (home null) and take the fill-ins.
 */
export function allocateTeams(counts: number[], teamCount: number): number[] {
  const total = counts.reduce((s, c) => s + c, 0);
  if (total === 0) return counts.map(() => 0);
  const target = Math.min(teamCount, total);
  const quotas = counts.map((c) => (c * teamCount) / total);
  const out = quotas.map((q, i) => Math.min(Math.floor(q), counts[i]));
  let left = target - out.reduce((s, x) => s + x, 0);
  const order = quotas
    .map((q, i) => ({ i, frac: q - Math.floor(q) }))
    .sort((a, b) => b.frac - a.frac || counts[b.i] - counts[a.i] || a.i - b.i);
  for (const { i } of order) {
    if (left === 0) break;
    if (out[i] < counts[i]) {
      out[i]++;
      left--;
    }
  }
  // Only reachable when categories are tiny (fewer players than their share
  // rounds up to); give the rest to whoever still has players to spare. A
  // lap that places nobody ends it — this once looped forever.
  while (left > 0) {
    let placed = false;
    for (let i = 0; i < counts.length && left > 0; i++) {
      if (out[i] < counts[i]) {
        out[i]++;
        left--;
        placed = true;
      }
    }
    if (!placed) break;
  }
  return out;
}

// -------- The engine --------

const FILL = "\u0000fill";

function shuffle<T>(xs: T[], random: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const isForeign = (p: Player) => p.isTaiwanese === false;
const skillSum = (ps: Player[]) => ps.reduce((s, p) => s + p.skill, 0);

export function buildTeams(
  strategy: GroupingStrategy,
  players: Player[],
  options: BuildOptions,
): BuiltTeam[] {
  const T = options.teamCount;
  const cap = options.maxForeignPerTeam ?? null;
  if (!Number.isInteger(T) || T < 1) throw new TeamBuildError(`隊伍數不正確：${T}`);
  if (players.length < T) {
    throw new TeamBuildError(`已確認球員需至少 ${T} 人（目前 ${players.length} 人）`);
  }
  const nForeign = players.filter(isForeign).length;
  if (cap !== null && nForeign > cap * T) {
    throw new TeamBuildError(
      `外籍球員有 ${nForeign} 人，每隊上限 ${cap} 人 × ${T} 隊最多只能排 ${cap * T} 人。請調高每隊外籍上限或增加隊數。`,
    );
  }

  const { classifier, mode } = strategyParts(strategy);
  const classOf = (p: Player): string => (classifier ? classifier.classify(p) ?? FILL : "all");
  const ideal = meanSkill(players);
  const pool = shuffle(players, options.random ?? Math.random);
  // Best first; the shuffle above breaks ties differently on every run.
  const bySkill = (ps: Player[]) => [...ps].sort((a, b) => b.skill - a.skill);

  const teams: Player[][] = Array.from({ length: T }, () => []);
  const homes: (string | null)[] = Array(T).fill(null);

  /** Smallest team among `idx`, then lowest skill total: a snake draft. */
  const pickTeam = (idx: number[], extra?: (i: number) => number) =>
    idx.reduce((best, i) => {
      const key = (j: number) => [extra ? extra(j) : 0, teams[j].length, skillSum(teams[j])];
      const [a, b] = [key(i), key(best)];
      const k = a.findIndex((v, n) => v !== b[n]);
      return k >= 0 && a[k] < b[k] ? i : best;
    }, idx[0]);
  const all = teams.map((_, i) => i);

  const fills = pool.filter((p) => classOf(p) === FILL);
  const leftovers: Player[] = [];

  if (mode === "together" && classifier) {
    const counts = classifier.categories.map((c) => pool.filter((p) => classOf(p) === c).length);
    const alloc = allocateTeams(counts, T);
    let next = 0;
    classifier.categories.forEach((c, ci) => {
      const members = bySkill(pool.filter((p) => classOf(p) === c));
      if (alloc[ci] === 0) {
        leftovers.push(...members);
        return;
      }
      const idx = Array.from({ length: alloc[ci] }, (_, k) => next + k);
      idx.forEach((i) => (homes[i] = c));
      next += alloc[ci];
      for (const p of members) teams[pickTeam(idx)].push(p);
    });
    // Teams from `next` on (fewer classified players than teams) keep home
    // null and are filled below with leftovers and fill-ins.
  } else {
    const cats = classifier ? classifier.categories : ["all"];
    for (const c of cats) {
      for (const p of bySkill(pool.filter((x) => classOf(x) === c))) {
        // Fewest of this category first, then the snake order.
        teams[pickTeam(all, (j) => teams[j].filter((x) => classOf(x) === c).length)].push(p);
      }
    }
  }
  // Players of a category with no team of its own, then the missing-data
  // fill-ins (D23: placed last, onto the smallest teams).
  for (const p of [...bySkill(leftovers), ...bySkill(fills)]) teams[pickTeam(all)].push(p);

  const maxSpread = mode === "together" ? 2 : 1;
  evenSizes(teams, homes, maxSpread, classOf, ideal);
  const capOk = (a: Player[], b: Player[]) =>
    cap === null || (a.filter(isForeign).length <= cap && b.filter(isForeign).length <= cap);
  optimise(teams, classOf, ideal, capOk);
  if (cap !== null) {
    enforceForeignCap(teams, cap, maxSpread, classOf, ideal);
    optimise(teams, classOf, ideal, capOk);
  }

  return teams.map((members, i) => ({ members, home: homes[i] }));
}

/**
 * Move players from the largest team to the smallest until sizes are within
 * `maxSpread`. Fill-ins move first, then players outside the donor's home
 * category, then home players; within that, whoever leaves both teams most
 * balanced.
 */
function evenSizes(
  teams: Player[][],
  homes: (string | null)[],
  maxSpread: number,
  classOf: (p: Player) => string,
  ideal: number,
) {
  for (let guard = 0; guard < 1000; guard++) {
    const order = teams.map((_, i) => i).sort((a, b) => teams[a].length - teams[b].length);
    const [small, big] = [order[0], order[order.length - 1]];
    if (teams[big].length - teams[small].length <= maxSpread) return;
    const rank = (p: Player) => (classOf(p) === FILL ? 0 : classOf(p) !== homes[big] ? 1 : 2);
    let best: Player | null = null;
    let bestKey: [number, number] = [Infinity, Infinity];
    for (const p of teams[big]) {
      const cost =
        imbalance(teams[big].filter((x) => x !== p), ideal) + imbalance([...teams[small], p], ideal);
      const key: [number, number] = [rank(p), cost];
      if (key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) {
        best = p;
        bestKey = key;
      }
    }
    teams[big] = teams[big].filter((x) => x !== best);
    teams[small].push(best!);
  }
}

/**
 * Swap same-class players between teams while it lowers total imbalance.
 * Same class (category, or both fill-ins) keeps every team's composition —
 * and so its note — unchanged. `allowed` guards the foreign cap.
 */
function optimise(
  teams: Player[][],
  classOf: (p: Player) => string,
  ideal: number,
  allowed: (a: Player[], b: Player[]) => boolean,
) {
  const cost = teams.map((t) => imbalance(t, ideal));
  for (let iter = 0; iter < 40; iter++) {
    let improved = false;
    for (let i = 0; i < teams.length; i++) {
      for (let j = i + 1; j < teams.length; j++) {
        for (let a = 0; a < teams[i].length; a++) {
          const pa = teams[i][a];
          for (let b = 0; b < teams[j].length; b++) {
            const pb = teams[j][b];
            if (classOf(pa) !== classOf(pb)) continue;
            const ti = [...teams[i]];
            ti[a] = pb;
            const tj = [...teams[j]];
            tj[b] = pa;
            const ci = imbalance(ti, ideal);
            const cj = imbalance(tj, ideal);
            if (ci + cj + 1e-6 < cost[i] + cost[j] && allowed(ti, tj)) {
              teams[i] = ti;
              teams[j] = tj;
              cost[i] = ci;
              cost[j] = cj;
              improved = true;
              // `pa` is stale now: it was captured before the swap put `pb`
              // at teams[i][a]. Carrying on would write `pa` into a team a
              // second time — a duplicate registration that later fails the
              // team_members primary key. The next pass finds what's missed.
              break;
            }
          }
        }
      }
    }
    if (!improved) return;
  }
}

/**
 * D8 team scope. Trade a foreigner on a team over the cap for a Taiwanese
 * player on a team with room — same class first, so compositions survive;
 * any class if that's all there is (the note then shows the move). If no
 * trade exists, a straight move within the size limit. Otherwise give up
 * with an error rather than field a team over the cap.
 */
function enforceForeignCap(
  teams: Player[][],
  cap: number,
  maxSpread: number,
  classOf: (p: Player) => string,
  ideal: number,
) {
  const count = (t: Player[]) => t.filter(isForeign).length;
  for (let guard = 0; guard < 1000; guard++) {
    const over = teams.findIndex((t) => count(t) > cap);
    if (over < 0) return;
    let best: { r: number; a: Player; b: Player | null; key: [number, number] } | null = null;
    for (let r = 0; r < teams.length; r++) {
      if (r === over || count(teams[r]) >= cap) continue;
      for (const a of teams[over].filter(isForeign)) {
        for (const b of teams[r].filter((p) => !isForeign(p))) {
          const to = teams[over].map((x) => (x === a ? b : x));
          const tr = teams[r].map((x) => (x === b ? a : x));
          const key: [number, number] = [classOf(a) === classOf(b) ? 0 : 1, imbalance(to, ideal) + imbalance(tr, ideal)];
          if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && key[1] < best.key[1])) {
            best = { r, a, b, key };
          }
        }
      }
    }
    if (!best) {
      const sizes = teams.map((t) => t.length);
      for (let r = 0; r < teams.length && !best; r++) {
        if (r === over || count(teams[r]) >= cap) continue;
        const after = [...sizes];
        after[over]--;
        after[r]++;
        if (Math.max(...after) - Math.min(...after) > maxSpread) continue;
        best = { r, a: teams[over].find(isForeign)!, b: null, key: [2, 0] };
      }
    }
    if (!best) {
      throw new TeamBuildError(`無法在每隊外籍上限 ${cap} 人的限制下分隊，請調高上限或調整名單。`);
    }
    const { r, a, b } = best;
    teams[over] = teams[over].filter((x) => x !== a);
    teams[r] = teams[r].filter((x) => x !== b);
    if (b) teams[over].push(b);
    teams[r].push(a);
  }
  throw new TeamBuildError(`無法在每隊外籍上限 ${cap} 人的限制下分隊，請調高上限或調整名單。`);
}

// -------- Notes --------

/** "2 位火局" but "1 位 AB 型": a space before a Latin label reads better. */
const countOf = (n: number, label: string) => `${n} 位${/^[A-Za-z]/.test(label) ? " " : ""}${label}`;

/**
 * What the organizer should know about a team's make-up (D15, D23), or null.
 *
 *   together  「水局隊含 2 位火局、1 位未填生日」 — the team's category is the
 *             one most of its members share
 *   mixed     「含 1 位未填生日、1 位無法判斷生肖」
 *   balanced  nothing
 *
 * Computed from the members as they are now, so it stays true after an
 * organizer drags players between teams on the board.
 */
export function teamNote(strategy: GroupingStrategy, members: ClassifiablePlayer[]): string | null {
  const { classifier, mode } = strategyParts(strategy);
  if (!classifier) return null;
  return describe(classifier, mode, members);
}

function describe(classifier: Classifier, mode: string, members: ClassifiablePlayer[]): string | null {
  const counts = new Map<string, number>();
  // Missing-data counts by reason (「未填生日」, 「無法判斷生肖」). Sorted so
  // the note doesn't reshuffle when members are reordered on the board.
  const missing = new Map<string, number>();
  for (const p of members) {
    const c = classifier.classify(p);
    if (c === null) {
      const why = classifier.missingLabel(p);
      missing.set(why, (missing.get(why) ?? 0) + 1);
    } else counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const missingPart = [...missing]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([why, n]) => countOf(n, why));
  if (mode !== "together") return missingPart.length ? `含 ${missingPart.join("、")}` : null;

  const home = classifier.categories.reduce<string | null>(
    (best, c) => ((counts.get(c) ?? 0) > (best ? counts.get(best) ?? 0 : 0) ? c : best),
    null,
  );
  const others = classifier.categories
    .filter((c) => c !== home && (counts.get(c) ?? 0) > 0)
    .map((c) => countOf(counts.get(c)!, classifier.label(c)));
  const parts = [...others, ...missingPart];
  if (parts.length === 0) return null;
  return home ? `${classifier.label(home)}隊含 ${parts.join("、")}` : `含 ${parts.join("、")}`;
}
