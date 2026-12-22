import type { Registration, Team } from "@/lib/db/types";
import type { ExpectedTeam, NewMember, TeamSnapshot } from "@/lib/teamReview";
import type { NonTaiwaneseScope } from "@/lib/db/types";

/** A team as the review screen holds it: the row plus its roster. */
export interface ReviewTeam {
  team: Team;
  /** Captain first, then by name. */
  roster: Registration[];
}

export interface ReviewSettings {
  min: number;
  max: number;
  scope: NonTaiwaneseScope;
  maxForeign: number;
}

export type RosterBody =
  | { action: "confirm" }
  | { action: "unconfirm" }
  | { action: "add_member"; member: NewMember }
  | { action: "remove_member"; registration_id: string }
  | { action: "rename"; name: string }
  | { action: "set_captain"; registration_id: string }
  | { action: "withdraw"; pin: string };

export function expectedOf({ team, roster }: ReviewTeam): ExpectedTeam {
  return {
    confirmed: team.confirmed_at !== null,
    memberIds: roster.map((r) => r.id),
    name: team.name,
    captainId: team.captain_registration_id,
  };
}

/**
 * The same snapshot the server decides on, built from what this screen has,
 * so the screen can explain up front why 確認付款 is unavailable. The server
 * still decides on its own copy.
 */
export function clientSnapshot(
  t: ReviewTeam,
  all: ReviewTeam[],
  s: ReviewSettings,
): TeamSnapshot {
  const confirmedForeignElsewhere = all
    .filter((o) => o.team.id !== t.team.id && o.team.confirmed_at !== null)
    .reduce((n, o) => n + o.roster.filter((r) => !r.is_taiwanese).length, 0);
  return {
    team_id: t.team.id,
    name: t.team.name,
    captain: t.team.captain_registration_id,
    confirmed: t.team.confirmed_at !== null,
    members: t.roster.map((r) => ({ id: r.id, is_taiwanese: r.is_taiwanese })),
    confirmed_foreign_elsewhere: confirmedForeignElsewhere,
    min: s.min,
    max: s.max,
    scope: s.scope,
    max_foreign: s.maxForeign,
    scheduled: false,
  };
}

/** POST to the team review route; throws with the server's message. */
export async function postRosterAction(t: ReviewTeam, body: RosterBody) {
  const res = await fetch(`/api/admin/teams/${t.team.id}/roster`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, expected: expectedOf(t) }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
    waiversLinked?: number;
  };
  if (!res.ok) throw new Error(json.message ?? json.error ?? `HTTP ${res.status}`);
  return json;
}
