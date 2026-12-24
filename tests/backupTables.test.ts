import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  BACKUP_TABLES,
  DATA_TABLES,
  NOT_BACKED_UP,
  buildBackupPayload,
} from "../lib/backup";
import { readSchema } from "./sqlSchema";

const schema = readSchema();

describe("which tables a backup carries", () => {
  it("reads the migrations correctly (self-check of tests/sqlSchema.ts)", () => {
    expect(schema.get("tournaments")).toEqual(expect.arrayContaining(["tie_orders", "theme_color", "name"]));
    expect(schema.get("team_members")).toEqual(["team_id", "registration_id"]);
    expect(schema.get("registrations")).not.toContain("unique");
  });

  it("every table in the migrations is backed up or left out on purpose", () => {
    // A new table fails here until it's added to lib/backup.ts (and then the
    // import RPC and the archive redaction) or to NOT_BACKED_UP with a reason.
    const listed = new Set<string>([...BACKUP_TABLES, ...Object.keys(NOT_BACKED_UP)]);
    const missing = [...schema.keys()].filter((t) => !listed.has(t));
    expect(missing).toEqual([]);
  });

  it("lists only tables that exist, each in one list", () => {
    for (const t of [...BACKUP_TABLES, ...Object.keys(NOT_BACKED_UP)]) {
      expect(schema.has(t), t).toBe(true);
    }
    const both = BACKUP_TABLES.filter((t) => t in NOT_BACKED_UP);
    expect(both).toEqual([]);
  });
});

/** Just enough of supabase-js for buildBackupPayload: every query of a table
 *  returns its rows; `counts` overrides the exact count PostgREST reports. */
function fakeDb(rows: Record<string, Record<string, unknown>[]>, counts: Record<string, number> = {}) {
  return {
    from(table: string) {
      const data = rows[table] ?? [];
      const q = {
        select: () => q,
        eq: () => q,
        in: () => q,
        maybeSingle: async () => ({ data: data[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown, fail?: (e: unknown) => unknown) =>
          Promise.resolve({ data, error: null, count: counts[table] ?? data.length }).then(ok, fail),
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

describe("buildBackupPayload", () => {
  const rows = {
    tournaments: [{ id: "t1" }],
    teams: [{ id: "team1" }],
    team_members: [{ team_id: "team1", registration_id: "r1" }],
    matches: [{ id: "m1" }],
    match_sets: [{ match_id: "m1", set_no: 1 }],
    tournament_logos: [{ tournament_id: "t1" }],
  };

  it("has every table of the list, children included", async () => {
    const p = await buildBackupPayload(fakeDb(rows));
    expect(Object.keys(p!).sort()).toEqual(["format_version", "tournament", ...DATA_TABLES].sort());
    expect(p!.team_members).toEqual(rows.team_members);
    expect(p!.match_sets).toEqual(rows.match_sets);
    expect(p!.tournament_logos).toEqual(rows.tournament_logos);
  });

  it("refuses a table that came back shorter than its count (PostgREST's row cap)", async () => {
    await expect(buildBackupPayload(fakeDb(rows, { matches: 1001 }))).rejects.toThrow(/matches 有 1001 筆/);
    await expect(buildBackupPayload(fakeDb(rows, { match_sets: 1001 }))).rejects.toThrow(/match_sets/);
  });

  it("is null without a tournament", async () => {
    expect(await buildBackupPayload(fakeDb({}))).toBeNull();
  });
});
