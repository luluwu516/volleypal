/**
 * The backup payload: what 下載賽事資料 downloads, what import's safety
 * snapshot stores, and what `import_tournament_payload()` reads back.
 *
 * One builder for all three, because v1 had two hand-written copies (export
 * and the import snapshot) that had to be kept in step by remembering to.
 *
 * Bump FORMAT_VERSION whenever the shape changes, together with the
 * `import_format_version` constant in the import RPC (same migration), and
 * add a vN → vN+1 converter for the archive viewer (D5).
 *
 * Admins are deliberately absent (PIN hashes). Everything else of the
 * tournament is in here, PII included, so a backup can rebuild a database
 * mid-event — treat the file accordingly.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export const FORMAT_VERSION = 2;

export interface BackupPayload {
  format_version: typeof FORMAT_VERSION;
  tournament: Record<string, unknown>;
  form_submissions: unknown[];
  registrations: unknown[];
  teams: unknown[];
  team_members: unknown[];
  waivers: unknown[];
  matches: unknown[];
  match_sets: unknown[];
  announcements: unknown[];
  /** D25. Absent from backups made before it; read as none. */
  tournament_logos: unknown[];
}

/** Null when there is no tournament yet. Throws on any read error: a backup
 *  missing a table is worse than no backup, because it looks complete. */
export async function buildBackupPayload(
  db: SupabaseClient,
): Promise<BackupPayload | null> {
  const { data: tournament, error } = await db
    .from("tournaments")
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!tournament) return null;
  const tid = tournament.id as string;

  const all = async (table: string) => {
    const { data, error } = await db.from(table).select("*").eq("tournament_id", tid);
    if (error) throw error;
    return data ?? [];
  };
  // These two have no tournament_id; reach them through their parents.
  const childrenOf = async (table: string, fk: string, parentIds: string[]) => {
    if (parentIds.length === 0) return [];
    const { data, error } = await db.from(table).select("*").in(fk, parentIds);
    if (error) throw error;
    return data ?? [];
  };

  const [formSubmissions, registrations, teams, waivers, matches, announcements, logos] =
    await Promise.all([
      all("form_submissions"),
      all("registrations"),
      all("teams"),
      all("waivers"),
      all("matches"),
      all("announcements"),
      all("tournament_logos"),
    ]);
  const [teamMembers, matchSets] = await Promise.all([
    childrenOf("team_members", "team_id", teams.map((t) => t.id as string)),
    childrenOf("match_sets", "match_id", matches.map((m) => m.id as string)),
  ]);

  return {
    format_version: FORMAT_VERSION,
    tournament,
    form_submissions: formSubmissions,
    registrations,
    teams,
    team_members: teamMembers,
    waivers,
    matches,
    match_sets: matchSets,
    announcements,
    tournament_logos: logos,
  };
}
