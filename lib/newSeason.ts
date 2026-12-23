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

/** Settings that can be blanked. Default: all kept. */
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

export const DEFAULT_RESET: ResetChoice = { venue: false, links: false, branding: false };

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

/**
 * The typed-name check. Trimmed and whitespace-collapsed, because the name
 * is typed on a phone keyboard; otherwise exact — the point is to make the
 * admin read which tournament they're about to clear.
 */
export function confirmNameMatches(typed: string, actual: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ");
  return norm(typed) !== "" && norm(typed) === norm(actual);
}
