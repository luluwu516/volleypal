import { supabaseAdmin } from "../supabase/server";
import type {
  Tournament,
  Team,
  Match,
  MatchSet,
  AnnouncementItem,
  Registration,
} from "./types";

/**
 * Returns the most recently created tournament. VolleyPal is single-tournament
 * at a time, so "current" = "latest".
 */
export async function getCurrentTournament(): Promise<Tournament | null> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("tournaments")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data as Tournament | null;
}

export async function listTeams(tournamentId: string): Promise<Team[]> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("teams")
    .select("*")
    .eq("tournament_id", tournamentId)
    .order("seed", { ascending: true, nullsFirst: false });
  if (error) throw error;
  return (data ?? []) as Team[];
}

export async function listMatches(tournamentId: string): Promise<Match[]> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("matches")
    .select("*")
    .eq("tournament_id", tournamentId)
    .order("scheduled_at", { ascending: true, nullsFirst: false });
  if (error) throw error;
  return (data ?? []) as Match[];
}

export async function listMatchSets(matchIds: string[]): Promise<MatchSet[]> {
  if (matchIds.length === 0) return [];
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("match_sets")
    .select("*")
    .in("match_id", matchIds)
    .order("set_no", { ascending: true });
  if (error) throw error;
  return (data ?? []) as MatchSet[];
}

/**
 * Announcements not yet expired, newest first. No tournament filter: a
 * database holds one tournament (D1), and the public poll calls this every
 * few seconds per phone, so it skips the tournament lookup and the
 * tournament_id column.
 */
export async function listAnnouncements(): Promise<AnnouncementItem[]> {
  const { data, error } = await supabaseAdmin()
    .from("announcements")
    .select("id, body, level, source, created_at, expires_at")
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as AnnouncementItem[];
}

export async function listRegistrations(
  tournamentId: string,
): Promise<Registration[]> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("registrations")
    .select("*")
    .eq("tournament_id", tournamentId);
  if (error) throw error;
  return (data ?? []) as Registration[];
}

/**
 * Admin-confirmed player count. head+exact so no rows cross the wire — the
 * public Home page only needs this to decide whether the roster is full.
 */
export async function countActiveRegistrations(
  tournamentId: string,
): Promise<number> {
  const db = supabaseAdmin();
  const { count, error } = await db
    .from("registrations")
    .select("id", { count: "exact", head: true })
    .eq("tournament_id", tournamentId)
    .eq("is_active", true);
  if (error) throw error;
  return count ?? 0;
}

/**
 * Team counts for the admin home tile (team mode). One query that reads only
 * `confirmed_at`, not whole team rows; a tournament has at most a few dozen
 * teams, far below PostgREST's 1000-row cap.
 */
export async function countTeamsForReview(
  tournamentId: string,
): Promise<{ total: number; unconfirmed: number }> {
  const { data, error } = await supabaseAdmin()
    .from("teams")
    .select("confirmed_at")
    .eq("tournament_id", tournamentId);
  if (error) throw error;
  const rows = (data ?? []) as { confirmed_at: string | null }[];
  return {
    total: rows.length,
    unconfirmed: rows.filter((r) => r.confirmed_at === null).length,
  };
}

/**
 * Whether any registration or team exists, waitlisted and unconfirmed ones
 * included. Once one does, the registration mode is fixed (D6): the rows
 * already have the other mode's shape. Head counts only, no rows.
 */
export async function hasRegistrationsOrTeams(tournamentId: string): Promise<boolean> {
  const db = supabaseAdmin();
  const [regs, teams] = await Promise.all([
    db.from("registrations").select("id", { count: "exact", head: true }).eq("tournament_id", tournamentId),
    db.from("teams").select("id", { count: "exact", head: true }).eq("tournament_id", tournamentId),
  ]);
  if (regs.error) throw regs.error;
  if (teams.error) throw teams.error;
  return (regs.count ?? 0) > 0 || (teams.count ?? 0) > 0;
}

/**
 * Whether any match is live or finished. From then on teams can't be rebuilt
 * or removed (一鍵分隊 / 取消分隊 would delete the scores with the matches).
 */
export async function hasStartedMatches(tournamentId: string): Promise<boolean> {
  const { count, error } = await supabaseAdmin()
    .from("matches")
    .select("id", { count: "exact", head: true })
    .eq("tournament_id", tournamentId)
    .in("status", ["live", "finished"]);
  if (error) throw error;
  return (count ?? 0) > 0;
}

/** D25: the logo's cache key, from its updated_at. */
export function logoVersion(updatedAt: string): number {
  return new Date(updatedAt).getTime();
}

/** D25: the current logo's version, or null when there is none. */
export async function getLogoVersion(tournamentId: string): Promise<number | null> {
  const { data, error } = await supabaseAdmin()
    .from("tournament_logos")
    .select("updated_at")
    .eq("tournament_id", tournamentId)
    .maybeSingle();
  if (error) throw error;
  return data ? logoVersion(data.updated_at as string) : null;
}

/**
 * D25: the logo's URL, or null when there is none. Reads only updated_at —
 * the image itself (up to 270 KB of base64) is fetched by the browser from
 * /api/logo, cached under this versioned URL.
 */
export async function getLogoSrc(tournamentId: string): Promise<string | null> {
  const version = await getLogoVersion(tournamentId);
  return version === null ? null : `/api/logo?v=${version}`;
}
