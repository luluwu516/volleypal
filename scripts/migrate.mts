/**
 * Apply pending migrations to every tournament deployment's database.
 *
 *   npm run migrate                       # status of every target (read-only)
 *   npm run migrate -- up                 # show the plan, confirm, apply
 *   npm run migrate -- up --target socal  # only some targets (repeatable)
 *   npm run migrate -- up --yes           # skip the confirmation prompt
 *
 * Targets come from `.migrate-targets.json` at the repo root (gitignored —
 * it holds production database passwords), or `--targets <path>`:
 *
 *   [
 *     { "name": "socal",  "url": "postgresql://postgres.xxxx:PASSWORD@aws-0-us-west-1.pooler.supabase.com:5432/postgres" },
 *     { "name": "norcal", "url": "postgresql://..." }
 *   ]
 *
 * Use Supabase's SESSION pooler string (Dashboard → Connect → Session
 * pooler, port 5432). The direct connection is IPv6-only on the free tier,
 * and the transaction pooler (6543) can't hold a transaction open across
 * the statements of a migration file.
 *
 * Rules this enforces (CLAUDE.md, D3):
 *   - Applied files are frozen. A file whose checksum no longer matches what
 *     was applied is reported, and that database is not migrated until it's
 *     resolved.
 *   - Files apply in version order. A pending file numbered BELOW one that's
 *     already applied (two branches each added a migration) is refused
 *     rather than run out of order.
 *   - A database with VolleyPal tables but no schema_migrations is a v1
 *     database. v2 does not upgrade those (D4); it's refused.
 *   - Each file runs in its own transaction together with its
 *     schema_migrations row, so a failure leaves nothing half-applied. A file
 *     whose first lines contain `-- migrate:no-transaction` runs without one
 *     (needed for e.g. CREATE INDEX CONCURRENTLY).
 *   - Running stops at the first failure, across all targets, so databases
 *     can't drift apart silently.
 *
 * The pure planning functions are exported for tests; the CLI runs only when
 * this file is executed directly.
 */

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";

// ---------------------------------------------------------------------------
// Pure planning
// ---------------------------------------------------------------------------

export interface MigrationFile {
  version: string;
  name: string;
  file: string;
  checksum: string;
  noTransaction: boolean;
}

export interface AppliedMigration {
  version: string;
  checksum: string | null;
}

export interface Target {
  name: string;
  url: string;
}

const FILE_PATTERN = /^(\d{4})_([a-z0-9_]+)\.sql$/;

export function checksumOf(sql: string): string {
  return createHash("sha256").update(sql).digest("hex");
}

/** Turn the migrations directory's contents into an ordered list. */
export function parseMigrationFiles(
  entries: Array<{ file: string; sql: string }>,
): MigrationFile[] {
  const out: MigrationFile[] = [];
  const seen = new Map<string, string>();
  for (const { file, sql } of entries) {
    if (!file.endsWith(".sql")) continue;
    const m = FILE_PATTERN.exec(file);
    if (!m) {
      throw new Error(
        `Migration file name must look like 0002_add_thing.sql: ${file}`,
      );
    }
    const [, version, name] = m;
    const clash = seen.get(version);
    if (clash) {
      throw new Error(`Two migrations share version ${version}: ${clash}, ${file}`);
    }
    seen.set(version, file);
    const head = sql.split("\n").slice(0, 10).join("\n");
    out.push({
      version,
      name,
      file,
      checksum: checksumOf(sql),
      noTransaction: /^--\s*migrate:no-transaction\s*$/m.test(head),
    });
  }
  return out.sort((a, b) => a.version.localeCompare(b.version));
}

export type DatabaseKind = "fresh" | "tracked" | "untracked_v1";

export function classifyDatabase(
  hasMigrationsTable: boolean,
  hasTournamentsTable: boolean,
): DatabaseKind {
  if (hasMigrationsTable) return "tracked";
  return hasTournamentsTable ? "untracked_v1" : "fresh";
}

export interface Plan {
  pending: MigrationFile[];
  /** Applied, but the file on disk has changed since. */
  drifted: MigrationFile[];
  /** Applied, but no such file in the repo — the database is ahead of
   *  this checkout (pull first), or a file was deleted. */
  unknown: string[];
  /** Pending files numbered below the highest applied version. */
  outOfOrder: MigrationFile[];
  /** Applied by hand (no checksum recorded); filled in on `up`. */
  missingChecksum: MigrationFile[];
  /** Whether `up` may proceed on this database. */
  blocked: boolean;
}

export function planTarget(
  files: MigrationFile[],
  applied: AppliedMigration[],
): Plan {
  const appliedByVersion = new Map(applied.map((a) => [a.version, a]));
  const fileVersions = new Set(files.map((f) => f.version));
  const highestApplied = applied
    .map((a) => a.version)
    .sort()
    .at(-1);

  const pending: MigrationFile[] = [];
  const drifted: MigrationFile[] = [];
  const outOfOrder: MigrationFile[] = [];
  const missingChecksum: MigrationFile[] = [];

  for (const f of files) {
    const a = appliedByVersion.get(f.version);
    if (!a) {
      pending.push(f);
      if (highestApplied && f.version < highestApplied) outOfOrder.push(f);
    } else if (a.checksum === null) {
      missingChecksum.push(f);
    } else if (a.checksum !== f.checksum) {
      drifted.push(f);
    }
  }
  const unknown = applied
    .map((a) => a.version)
    .filter((v) => !fileVersions.has(v))
    .sort();

  return {
    pending,
    drifted,
    unknown,
    outOfOrder,
    missingChecksum,
    blocked: drifted.length > 0 || unknown.length > 0 || outOfOrder.length > 0,
  };
}

export function parseTargets(json: unknown): Target[] {
  if (!Array.isArray(json) || json.length === 0) {
    throw new Error("Targets file must be a non-empty JSON array.");
  }
  const names = new Set<string>();
  return json.map((t, i) => {
    if (
      typeof t !== "object" || t === null ||
      typeof (t as Target).name !== "string" ||
      typeof (t as Target).url !== "string" ||
      !(t as Target).name || !(t as Target).url
    ) {
      throw new Error(`Target #${i + 1} needs a "name" and a "url".`);
    }
    const { name, url } = t as Target;
    if (names.has(name)) throw new Error(`Duplicate target name: ${name}`);
    names.add(name);
    return { name, url };
  });
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_DIR = path.join(ROOT, "supabase", "migrations");

interface Args {
  command: "status" | "up";
  only: string[];
  yes: boolean;
  targetsPath: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    command: "status",
    only: [],
    yes: false,
    targetsPath: path.join(ROOT, ".migrate-targets.json"),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "status" || a === "up") args.command = a;
    else if (a === "--yes" || a === "-y") args.yes = true;
    else if (a === "--target") args.only.push(argv[++i] ?? "");
    else if (a === "--targets") args.targetsPath = path.resolve(argv[++i] ?? "");
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

function loadFiles(): MigrationFile[] {
  return parseMigrationFiles(
    readdirSync(MIGRATIONS_DIR).map((file) => ({
      file,
      sql: readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"),
    })),
  );
}

function connect(url: string): pg.Client {
  const host = new URL(url).hostname;
  const local = host === "localhost" || host === "127.0.0.1";
  // Supabase presents a certificate from its own CA, not a public one.
  return new pg.Client({
    connectionString: url,
    ssl: local ? false : { rejectUnauthorized: false },
  });
}

async function inspect(client: pg.Client) {
  const { rows } = await client.query<{ t: string | null; m: string | null }>(
    `select to_regclass('public.tournaments')::text as t,
            to_regclass('public.schema_migrations')::text as m`,
  );
  const kind = classifyDatabase(rows[0].m !== null, rows[0].t !== null);
  const applied: AppliedMigration[] =
    kind === "tracked"
      ? (
          await client.query<AppliedMigration>(
            "select version, checksum from schema_migrations order by version",
          )
        ).rows
      : [];
  return { kind, applied };
}

function describe(name: string, kind: DatabaseKind, plan: Plan): string[] {
  const lines = [`■ ${name}`];
  if (kind === "untracked_v1") {
    lines.push(
      "  ✗ v1 資料庫（有資料表但沒有 schema_migrations）。v2 不升級 v1，依 D4 要重建。",
    );
    return lines;
  }
  if (kind === "fresh") lines.push("  · 空資料庫，會從 0001 開始建立");
  for (const f of plan.drifted)
    lines.push(`  ✗ ${f.file} 已套用過，但檔案內容被改過（已套用的檔案不能改）`);
  for (const v of plan.unknown)
    lines.push(`  ✗ 資料庫有 ${v}，但 repo 裡沒有這個檔案（先 pull？）`);
  for (const f of plan.outOfOrder)
    lines.push(`  ✗ ${f.file} 編號比已套用的還小，不能插隊套用`);
  for (const f of plan.missingChecksum)
    lines.push(`  · ${f.file} 是手動套用的，up 時會補上 checksum`);
  if (plan.pending.length === 0 && !plan.blocked) lines.push("  ✓ 已是最新");
  for (const f of plan.pending)
    lines.push(`  → 待套用 ${f.file}${f.noTransaction ? "（不包 transaction）" : ""}`);
  return lines;
}

async function applyFile(client: pg.Client, f: MigrationFile) {
  const sql = readFileSync(path.join(MIGRATIONS_DIR, f.file), "utf8");
  const record = {
    text: `insert into schema_migrations (version, name, checksum)
           values ($1, $2, $3)
           on conflict (version) do update
             set name = excluded.name, checksum = excluded.checksum`,
    values: [f.version, f.name, f.checksum],
  };
  if (f.noTransaction) {
    await client.query(sql);
    await client.query(record);
    return;
  }
  await client.query("begin");
  try {
    await client.query(sql);
    await client.query(record);
    await client.query("commit");
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!existsSync(args.targetsPath)) {
    throw new Error(
      `找不到 ${path.relative(ROOT, args.targetsPath)}。格式見 scripts/migrate.mts 開頭的說明。`,
    );
  }
  let targets = parseTargets(JSON.parse(readFileSync(args.targetsPath, "utf8")));
  if (args.only.length > 0) {
    const missing = args.only.filter((n) => !targets.some((t) => t.name === n));
    if (missing.length) throw new Error(`沒有這個 target：${missing.join(", ")}`);
    targets = targets.filter((t) => args.only.includes(t.name));
  }
  const files = loadFiles();

  // Phase 1: inspect everything before touching anything.
  const states = [];
  for (const t of targets) {
    const client = connect(t.url);
    await client.connect();
    try {
      const { kind, applied } = await inspect(client);
      const plan = planTarget(files, applied);
      states.push({ target: t, kind, plan });
      console.log(describe(t.name, kind, plan).join("\n"));
    } finally {
      await client.end();
    }
  }

  const blocked = states.filter((s) => s.kind === "untracked_v1" || s.plan.blocked);
  const work = states.filter(
    (s) =>
      s.kind !== "untracked_v1" &&
      !s.plan.blocked &&
      (s.plan.pending.length > 0 || s.plan.missingChecksum.length > 0),
  );

  if (args.command === "status") {
    if (blocked.length) process.exitCode = 1;
    return;
  }
  if (blocked.length) {
    throw new Error(
      `${blocked.map((s) => s.target.name).join(", ")} 有問題，先處理上面標 ✗ 的項目。這次什麼都沒套用。`,
    );
  }
  if (work.length === 0) {
    console.log("\n全部已是最新。");
    return;
  }

  if (!args.yes) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(
      `\n要對 ${work.map((s) => s.target.name).join(", ")} 套用以上變更？輸入 yes 繼續：`,
    );
    rl.close();
    if (answer.trim() !== "yes") {
      console.log("已取消，什麼都沒套用。");
      return;
    }
  }

  // Phase 2: apply, stopping at the first failure anywhere.
  for (const s of work) {
    const client = connect(s.target.url);
    await client.connect();
    try {
      for (const f of s.plan.missingChecksum) {
        await client.query(
          "update schema_migrations set checksum = $2, name = $3 where version = $1 and checksum is null",
          [f.version, f.checksum, f.name],
        );
      }
      for (const f of s.plan.pending) {
        process.stdout.write(`${s.target.name}: ${f.file} … `);
        try {
          await applyFile(client, f);
        } catch (e) {
          console.log("失敗");
          throw new Error(
            `${s.target.name} 套用 ${f.file} 失敗，這個檔案已 rollback。` +
              `${s.target.name} 之後的檔案、以及還沒輪到的 target 都沒有套用；前面已完成的不受影響。\n${(e as Error).message}`,
          );
        }
        console.log("完成");
      }
    } finally {
      await client.end();
    }
  }
  console.log("\n全部完成。");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e: unknown) => {
    console.error(`\n${(e as Error).message}`);
    process.exitCode = 1;
  });
}
