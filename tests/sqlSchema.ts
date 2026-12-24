/**
 * The schema as the migrations write it: table names and each table's
 * columns, read from supabase/migrations/*.sql in order. For tests that must
 * notice a new table or column the moment a migration adds it (backup
 * coverage, archive redaction), without a database and without a fixture
 * someone has to remember to regenerate.
 *
 * Understands what the migrations use: `create table x (...)` and
 * `alter table x add column / drop column / rename column`. A migration that
 * changes tables some other way needs this taught first; the self-check in
 * tests/backupTables.test.ts compares a few known columns.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIR = join(__dirname, "..", "supabase", "migrations");

const NOT_A_COLUMN = new Set(["constraint", "unique", "primary", "check", "foreign", "exclude"]);

/** Top-level comma-separated items of a parenthesised body. */
function items(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of body) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

export function readSchema(): Map<string, string[]> {
  const tables = new Map<string, string[]>();
  const files = readdirSync(DIR).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
  for (const f of files) {
    // Comments out first: they mention tables and columns in prose.
    const sql = readFileSync(join(DIR, f), "utf8").replace(/--[^\n]*/g, "");

    for (const m of sql.matchAll(/\bcreate table (?:if not exists )?(\w+)\s*\(/gi)) {
      // Body: from the "(" to its matching ")".
      let depth = 0;
      let i = m.index! + m[0].length - 1;
      const start = i + 1;
      for (; i < sql.length; i++) {
        if (sql[i] === "(") depth++;
        else if (sql[i] === ")" && --depth === 0) break;
      }
      const cols = items(sql.slice(start, i))
        .map((item) => item.split(/\s+/)[0].toLowerCase())
        .filter((w) => !NOT_A_COLUMN.has(w));
      tables.set(m[1].toLowerCase(), cols);
    }

    const alter = /\balter table (?:only )?(?:if exists )?(\w+)\s+(add|drop|rename) column (?:if (?:not )?exists )?(\w+)(?:\s+to\s+(\w+))?/gi;
    for (const [, table, op, col, renamed] of sql.matchAll(alter)) {
      const cols = tables.get(table.toLowerCase());
      if (!cols) throw new Error(`${f}: alter table ${table} before it was created`);
      const c = col.toLowerCase();
      if (op.toLowerCase() === "add") cols.push(c);
      else if (op.toLowerCase() === "drop") cols.splice(cols.indexOf(c), 1);
      else cols.splice(cols.indexOf(c), 1, renamed.toLowerCase());
    }
  }
  return tables;
}
