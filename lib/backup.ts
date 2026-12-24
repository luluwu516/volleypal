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
 *
 * Every table in supabase/migrations is either in BACKUP_TABLES or in
 * NOT_BACKED_UP; tests/backupTables.test.ts fails until a new table is put
 * in one of them. A new backed-up table also needs the import RPC and the
 * archive redaction (lib/archive/redact.ts) to know about it.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export const FORMAT_VERSION = 2;

/** Tables with a tournament_id, read whole. */
const OWNED_TABLES = [
  "form_submissions",
  "registrations",
  "teams",
  "waivers",
  "matches",
  "announcements",
  /** D25. Absent from backups made before it; read as none. */
  "tournament_logos",
] as const;

/** Tables without a tournament_id, reached through their parent. */
const CHILD_TABLES = {
  team_members: { fk: "team_id", parent: "teams" },
  match_sets: { fk: "match_id", parent: "matches" },
} as const;

/** The payload's lists, one per table, besides the tournament row itself. */
export const DATA_TABLES = [
  ...OWNED_TABLES,
  ...(Object.keys(CHILD_TABLES) as (keyof typeof CHILD_TABLES)[]),
] as const;
export type DataTable = (typeof DATA_TABLES)[number];

export const BACKUP_TABLES = ["tournaments", ...DATA_TABLES] as const;

/** Left out on purpose, with why. */
export const NOT_BACKED_UP: Record<string, string> = {
  admins: "PIN hashes",
  score_edits: "scoring audit; kept in place by the import RPC instead",
  rate_limits: "transient",
  import_backups: "the snapshots themselves",
  schema_migrations: "per database, written by the migration script",
};

export type BackupPayload = {
  format_version: typeof FORMAT_VERSION;
  tournament: Record<string, unknown>;
} & Record<DataTable, unknown[]>;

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

  // PostgREST caps a response at its max-rows setting (1000 on Supabase) and
  // cuts the rest silently. A truncated table is the same "looks complete"
  // failure as a missing one, so the count is checked against what arrived.
  const complete = (table: string) =>
    ({ data, error, count }: { data: unknown[] | null; error: unknown; count: number | null }) => {
      if (error) throw error;
      const rows = (data ?? []) as Record<string, unknown>[];
      if (count !== null && count !== rows.length) {
        throw new Error(`${table} 有 ${count} 筆，但只讀到 ${rows.length} 筆`);
      }
      return rows;
    };

  const owned = await Promise.all(
    OWNED_TABLES.map((table) =>
      db
        .from(table)
        .select("*", { count: "exact" })
        .eq("tournament_id", tid)
        .then(complete(table)),
    ),
  );
  const out = Object.fromEntries(OWNED_TABLES.map((t, i) => [t, owned[i]])) as Record<
    string,
    Record<string, unknown>[]
  >;

  const children = await Promise.all(
    Object.entries(CHILD_TABLES).map(([table, { fk, parent }]) => {
      const ids = out[parent].map((r) => r.id as string);
      if (ids.length === 0) return Promise.resolve([]);
      return db
        .from(table)
        .select("*", { count: "exact" })
        .in(fk, ids)
        .then(complete(table));
    }),
  );
  Object.keys(CHILD_TABLES).forEach((t, i) => (out[t] = children[i]));

  return {
    format_version: FORMAT_VERSION,
    tournament,
    ...(out as Record<DataTable, unknown[]>),
  };
}

function errorMessage(e: unknown): string {
  // PostgrestError isn't an Error instance.
  return typeof e === "object" && e && "message" in e
    ? String((e as { message: unknown }).message)
    : String(e);
}

/**
 * Before a destructive change (import, start new season): write the current
 * state to import_backups. Returns the reason to abort, or null to go ahead;
 * callers must not touch anything when it isn't null. The stored payload has
 * the export's shape, so it can be fed straight back through import.
 */
export async function snapshotBeforeChange(
  db: SupabaseClient,
  adminId: string,
  reason: string,
): Promise<string | null> {
  let snapshot: BackupPayload | null;
  try {
    snapshot = await buildBackupPayload(db);
  } catch (e) {
    return `無法建立備份，已中止：${errorMessage(e)}`;
  }
  if (!snapshot) return null; // nothing to lose
  const { error } = await db.from("import_backups").insert({
    created_by: adminId,
    reason,
    payload: { ...snapshot, snapshotted_at: new Date().toISOString() },
  });
  return error ? `無法建立備份，已中止：${error.message}` : null;
}
