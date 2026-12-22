/**
 * Team mode's review rules (D7, D8): confirming a team, editing its roster,
 * the waiver reminder, and which teams go into the schedule. Pure, so the
 * rules are tested here; the routes read the state, decide with these, and
 * hand the same state back to the database as the condition of the write
 * (team_review_snapshot / edit_team in 0001), so a decision is never applied
 * to data that moved under it.
 */

import type { GenderType, NonTaiwaneseScope } from "./db/types";
import { teamSizeIssue } from "./forms/teamForm";
import { teamConfirmForeignIssue } from "./foreignQuota";
import { isValidTeamCount, MAX_TEAMS, MIN_TEAMS } from "./tournamentFormat";

/**
 * What team_review_snapshot() returns: everything a roster decision depends
 * on. edit_team() recomputes it under the tournament lock and refuses the
 * write if it differs from the one the route decided on.
 */
export interface TeamSnapshot {
  team_id: string;
  name: string;
  captain: string | null;
  confirmed: boolean;
  /** Sorted by id. */
  members: { id: string; is_taiwanese: boolean }[];
  /** Non-Taiwanese members of the other confirmed teams. */
  confirmed_foreign_elsewhere: number;
  min: number;
  max: number;
  scope: NonTaiwaneseScope;
  max_foreign: number;
  /** In a match that isn't canceled, as a side or as referee. */
  scheduled: boolean;
}

/** What the admin's screen showed when they pressed the button. */
export interface ExpectedTeam {
  confirmed: boolean;
  memberIds: string[];
  name: string;
  captainId: string | null;
}

export function sameAsExpected(s: TeamSnapshot, e: ExpectedTeam): boolean {
  return (
    s.confirmed === e.confirmed &&
    s.name === e.name &&
    s.captain === e.captainId &&
    sameTeamSet(
      s.members.map((m) => m.id),
      e.memberIds,
    )
  );
}

export interface NewMember {
  name: string;
  email: string;
  phone: string | null;
  gender: GenderType | null;
  is_taiwanese: boolean;
}

export type RosterAction =
  | { action: "confirm" }
  | { action: "unconfirm" }
  | { action: "add_member"; member: NewMember }
  | { action: "remove_member"; registration_id: string }
  | { action: "rename"; name: string }
  | { action: "set_captain"; registration_id: string }
  | { action: "withdraw" };

/** Why this team can't be confirmed now, or null. Every reason, joined. */
export function confirmIssue(s: TeamSnapshot): string | null {
  const teamForeign = s.members.filter((m) => !m.is_taiwanese).length;
  const reasons = [
    teamSizeIssue(s.members.length, s.min, s.max),
    teamConfirmForeignIssue(s.scope, s.max_foreign, {
      teamForeign,
      confirmedForeign: s.confirmed_foreign_elsewhere,
    }),
  ].filter((r): r is string => r !== null);
  return reasons.length > 0 ? reasons.join("；") : null;
}

/**
 * Additions stop at the upper bound. Nothing else holds one up — not the
 * foreign quota, even on a confirmed team (2026-12 decision: the card shows
 * a reminder instead), and not the waiver (D7).
 */
export function addMemberIssue(s: TeamSnapshot): string | null {
  if (s.members.length + 1 > s.max) {
    return `隊伍已有 ${s.members.length} 人，達到上限 ${s.max} 人，不能再新增`;
  }
  return null;
}

export type ActionCheck = { kind: "stale" } | { kind: "refused"; message: string } | null;

const SCHEDULED =
  "這隊已在賽程裡（比賽或裁判）。請先在賽程把它的比賽改成「取消」、裁判換成別隊，再操作";

/**
 * Whether this action can go ahead on this team. "stale" = the action no
 * longer makes sense on the team as it is (another phone got there first),
 * which the route answers with a 409 like any other mismatch.
 *
 * Removing below the lower bound is allowed on purpose (a player drops out
 * and the captain is still looking): the card turns amber instead.
 */
export function rosterActionCheck(a: RosterAction, s: TeamSnapshot): ActionCheck {
  const isMember = (id: string) => s.members.some((m) => m.id === id);
  const refuse = (message: string | null): ActionCheck =>
    message === null ? null : { kind: "refused", message };
  switch (a.action) {
    case "confirm":
      if (s.confirmed) return { kind: "stale" };
      return refuse(confirmIssue(s));
    case "unconfirm":
      if (!s.confirmed) return { kind: "stale" };
      return refuse(s.scheduled ? `不能取消確認：${SCHEDULED}` : null);
    case "withdraw":
      return refuse(s.scheduled ? `不能刪除：${SCHEDULED}` : null);
    case "add_member":
      return refuse(addMemberIssue(s));
    case "remove_member":
      if (!isMember(a.registration_id)) return { kind: "stale" };
      return refuse(a.registration_id === s.captain ? "要移除的是隊長，請先把隊長換成別人" : null);
    case "set_captain":
      if (!isMember(a.registration_id)) return { kind: "stale" };
      return refuse(a.registration_id === s.captain ? "他已經是隊長" : null);
    case "rename":
      return refuse(a.name.trim() === s.name ? "隊名沒有改變" : null);
  }
}

export function teamWaiverProgress(
  memberIds: string[],
  signedIds: Set<string>,
): { signed: number; total: number; unsigned: string[] } {
  const unsigned = memberIds.filter((id) => !signedIds.has(id));
  return { signed: memberIds.length - unsigned.length, total: memberIds.length, unsigned };
}

/**
 * What a team card marks in amber. None of these block anything at this
 * point: the size bound is enforced at confirmation and on additions, the
 * foreign cap at confirmation, and the waiver never (D7).
 *
 * The foreign reminder is the team scope's; the tournament scope is a total,
 * shown once in the page header.
 */
export function teamCardFlags(t: {
  size: number;
  min: number;
  max: number;
  foreign: number;
  scope: NonTaiwaneseScope;
  maxForeign: number;
  signed: number;
}): { sizeIssue: string | null; foreignWarning: string | null; waiverIncomplete: boolean } {
  return {
    sizeIssue: teamSizeIssue(t.size, t.min, t.max),
    foreignWarning:
      t.scope === "team" && t.foreign > t.maxForeign
        ? `非台灣 ${t.foreign} 人，超過每隊上限 ${t.maxForeign} 人`
        : null,
    waiverIncomplete: t.signed < t.size,
  };
}

interface Reviewable {
  id: string;
  name: string;
  seed: number | null;
  confirmed_at: string | null;
  created_at: string;
}

/** Unconfirmed teams (to act on) above confirmed ones (in seed order). */
export function reviewSections<T extends Reviewable>(teams: T[]): { pending: T[]; confirmed: T[] } {
  const pending = teams
    .filter((t) => t.confirmed_at === null)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  return { pending, confirmed: confirmedSeedOrder(teams) };
}

/**
 * The order the schedule snake-drafts confirmed teams into groups. Team mode
 * has no skill ratings to seed by, so the admin orders them by hand or draws
 * lots (2026-12 decision). Confirming appends to the end; a team with no seed
 * (shouldn't happen, but cheap to handle) sorts after the seeded ones.
 */
export function confirmedSeedOrder<T extends Reviewable>(teams: T[]): T[] {
  return teams
    .filter((t) => t.confirmed_at !== null)
    .sort(
      (a, b) =>
        (a.seed ?? Infinity) - (b.seed ?? Infinity) ||
        a.confirmed_at!.localeCompare(b.confirmed_at!) ||
        a.name.localeCompare(b.name),
    );
}

export function sameTeamSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((x, i) => x === sb[i]);
}

/** Fisher–Yates. `rand` is injectable for tests. */
export function shuffled<T>(items: T[], rand: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Whether this many confirmed teams make a format (team mode schedules the
 * confirmed teams, and num_teams follows them — 2026-12 decision).
 */
export function scheduleTeamCountIssue(count: number, numGroups: number): string | null {
  if (isValidTeamCount(count, numGroups)) return null;
  const min = Math.max(MIN_TEAMS, 2 * numGroups);
  if (count < min) return `已確認 ${count} 隊，${numGroups} 組至少要 ${min} 隊`;
  if (count > MAX_TEAMS) return `已確認 ${count} 隊，最多只能 ${MAX_TEAMS} 隊`;
  return `已確認 ${count} 隊，無法平均分成 ${numGroups} 組。請再確認或取消確認隊伍，或到賽事設定改分組數`;
}
