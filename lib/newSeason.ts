/**
 * "Start a new season" (D17): which parts of the tournament survive.
 *
 * Pure, so the page (checkboxes) and the route (validation) agree, and so it
 * can be tested. The start_new_season RPC applies the same implications
 * again in SQL — this is the readable copy, that one is the guarantee.
 */

/** Data that can be kept or cleared. Default: all cleared. */
export interface ClearChoice {
  /** Registrations, with the form submissions and waivers behind them. */
  registrations: boolean;
  /** Teams and their members. */
  teams: boolean;
  /** Matches, with their sets and scoring audit. */
  matches: boolean;
  announcements: boolean;
}

/**
 * Settings that can be blanked. Default: all reset. One deployment is shared
 * by cups taking turns, so a new season is nearly always a different cup, and
 * last cup's venue, form links, response sheets and logo are wrong for it
 * (kept, the home page would send players to last cup's form, and the
 * reconcile page would offer last cup's sheet as missing registrations).
 */
export interface ResetChoice {
  /** Venue address, transport, nearby, lunch/drink, dinner. */
  venue: boolean;
  /** Rules doc, form URLs, response sheet IDs. */
  links: boolean;
  /** Theme color back to the default, logo removed (D25). */
  branding: boolean;
}

export const DEFAULT_CLEAR: ClearChoice = {
  registrations: true,
  teams: true,
  matches: true,
  announcements: true,
};

export const DEFAULT_RESET: ResetChoice = { venue: true, links: true, branding: true };

/** Checked by default for the same reason: last cup's organizers would keep
 *  access to the new cup's registrations. */
export const DEFAULT_DISABLE_OTHER_ADMINS = true;

/**
 * Clearing something clears what's built on top of it:
 * registrations → teams (their members are gone; in team mode the team
 * came from the same submission) → matches (they'd point at deleted teams).
 * Returns which items are forced, so the UI can show them checked and locked.
 */
export function applyClearImplications(c: ClearChoice): {
  effective: ClearChoice;
  forced: { teams: boolean; matches: boolean };
} {
  const teamsForced = c.registrations;
  const teams = c.teams || teamsForced;
  const matchesForced = teams;
  return {
    effective: { ...c, teams, matches: c.matches || matchesForced },
    forced: { teams: teamsForced, matches: matchesForced },
  };
}

/** The new cup's name, as stored: trimmed, inner whitespace collapsed. */
export function normalizeName(s: string): string {
  return s.trim().replace(/\s+/g, " ");
}

/**
 * What's wrong with the new season's name and year, or null. The same rules
 * as start_new_season(): the year may stay (北加 and 南加 of one year are two
 * seasons) but never go back, the name can't be blank, and at least one of
 * the two must change, which is also what makes a double submit stale.
 */
export function newSeasonIssue(
  next: { name: string; year: number },
  current: { name: string; year: number },
): string | null {
  const name = normalizeName(next.name);
  if (name === "") return "請輸入新的賽事名稱";
  if (!Number.isInteger(next.year) || next.year < current.year) {
    return `年份不能早於目前的 ${current.year} 年`;
  }
  if (next.year === current.year && name === current.name) {
    return "新的賽事名稱和年份不能和目前完全相同";
  }
  return null;
}

/**
 * The typed-name check. Trimmed and whitespace-collapsed, because the name
 * is typed on a phone keyboard; otherwise exact — the point is to make the
 * admin read which tournament they're about to clear.
 */
export function confirmNameMatches(typed: string, actual: string): boolean {
  return normalizeName(typed) !== "" && normalizeName(typed) === normalizeName(actual);
}
