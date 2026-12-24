import { describe, expect, it } from "vitest";
import {
  checksumOf,
  classifyDatabase,
  parseMigrationFiles,
  parseTargets,
  planTarget,
  sslOptions,
} from "../scripts/migrate.mjs";

const files = parseMigrationFiles([
  { file: "0002_add_x.sql", sql: "alter table t add column x int;" },
  { file: "0001_init.sql", sql: "create table t ();" },
  { file: "0003_index.sql", sql: "-- migrate:no-transaction\ncreate index concurrently i on t (x);" },
  { file: "README.md", sql: "not a migration" },
]);
const sum = (v: string) => files.find((f) => f.version === v)!.checksum;

describe("parseMigrationFiles", () => {
  it("orders by version and skips non-SQL files", () => {
    expect(files.map((f) => f.file)).toEqual([
      "0001_init.sql",
      "0002_add_x.sql",
      "0003_index.sql",
    ]);
  });

  it("reads the no-transaction marker from the file head", () => {
    expect(files.map((f) => f.noTransaction)).toEqual([false, false, true]);
  });

  it("rejects badly named files instead of skipping them", () => {
    expect(() =>
      parseMigrationFiles([{ file: "2_add.sql", sql: "" }]),
    ).toThrow(/0002_add_thing/);
  });

  it("rejects two files with the same version", () => {
    expect(() =>
      parseMigrationFiles([
        { file: "0002_a.sql", sql: "" },
        { file: "0002_b.sql", sql: "" },
      ]),
    ).toThrow(/share version 0002/);
  });
});

describe("classifyDatabase", () => {
  it("tells fresh, tracked and v1 databases apart", () => {
    expect(classifyDatabase(false, false)).toBe("fresh");
    expect(classifyDatabase(true, true)).toBe("tracked");
    expect(classifyDatabase(false, true)).toBe("untracked_v1");
  });
});

describe("planTarget", () => {
  it("plans everything for a fresh database", () => {
    const plan = planTarget(files, []);
    expect(plan.pending.map((f) => f.version)).toEqual(["0001", "0002", "0003"]);
    expect(plan.blocked).toBe(false);
  });

  it("plans only what's missing", () => {
    const plan = planTarget(files, [
      { version: "0001", checksum: sum("0001") },
      { version: "0002", checksum: sum("0002") },
    ]);
    expect(plan.pending.map((f) => f.version)).toEqual(["0003"]);
    expect(plan.blocked).toBe(false);
  });

  it("is a no-op when up to date", () => {
    const plan = planTarget(
      files,
      files.map((f) => ({ version: f.version, checksum: f.checksum })),
    );
    expect(plan.pending).toEqual([]);
    expect(plan.blocked).toBe(false);
  });

  it("blocks when an applied file was edited", () => {
    const plan = planTarget(files, [
      { version: "0001", checksum: checksumOf("something else") },
    ]);
    expect(plan.drifted.map((f) => f.version)).toEqual(["0001"]);
    expect(plan.blocked).toBe(true);
  });

  it("blocks when the database has a migration this checkout doesn't", () => {
    const plan = planTarget(files, [
      ...files.map((f) => ({ version: f.version, checksum: f.checksum })),
      { version: "0004", checksum: "x" },
    ]);
    expect(plan.unknown).toEqual(["0004"]);
    expect(plan.blocked).toBe(true);
  });

  it("refuses to slot a lower-numbered file in after a higher one", () => {
    const plan = planTarget(files, [
      { version: "0001", checksum: sum("0001") },
      { version: "0003", checksum: sum("0003") },
    ]);
    expect(plan.outOfOrder.map((f) => f.version)).toEqual(["0002"]);
    expect(plan.blocked).toBe(true);
  });

  it("accepts a hand-run file without a checksum and marks it for filling", () => {
    const plan = planTarget(files, [{ version: "0001", checksum: null }]);
    expect(plan.missingChecksum.map((f) => f.version)).toEqual(["0001"]);
    expect(plan.pending.map((f) => f.version)).toEqual(["0002", "0003"]);
    expect(plan.blocked).toBe(false);
  });
});

describe("parseTargets", () => {
  it("accepts a list of named URLs", () => {
    expect(parseTargets([{ name: "socal", url: "postgresql://x" }])).toEqual([
      { name: "socal", url: "postgresql://x" },
    ]);
  });

  it("keeps an absolute CA path and refuses a relative one", () => {
    expect(parseTargets([{ name: "a", url: "postgresql://x", ca: "/secrets/ca.crt" }])).toEqual([
      { name: "a", url: "postgresql://x", ca: "/secrets/ca.crt" },
    ]);
    expect(() => parseTargets([{ name: "a", url: "postgresql://x", ca: "ca.crt" }])).toThrow(/absolute/);
    expect(() => parseTargets([{ name: "a", url: "postgresql://x", ca: 1 }])).toThrow(/absolute/);
  });

  it("rejects an empty list, a missing field, and duplicate names", () => {
    expect(() => parseTargets([])).toThrow();
    expect(() => parseTargets([{ name: "socal" }])).toThrow(/name.*url/);
    expect(() =>
      parseTargets([
        { name: "a", url: "x" },
        { name: "a", url: "y" },
      ]),
    ).toThrow(/Duplicate/);
  });
});

describe("sslOptions", () => {
  const remote = "postgresql://u:p@aws-0-us-west-1.pooler.supabase.com:5432/postgres";

  it("verifies the server when the target has its CA, local or not", () => {
    expect(sslOptions(remote, "CERT")).toEqual({ ca: "CERT", rejectUnauthorized: true });
    expect(sslOptions("postgresql://u:p@localhost:55432/postgres", "CERT")).toEqual({
      ca: "CERT",
      rejectUnauthorized: true,
    });
  });

  it("without a CA: encrypted but unverified remotely, plain locally", () => {
    expect(sslOptions(remote, null)).toEqual({ rejectUnauthorized: false });
    expect(sslOptions("postgresql://u:p@127.0.0.1:55432/postgres", null)).toBe(false);
  });
});
