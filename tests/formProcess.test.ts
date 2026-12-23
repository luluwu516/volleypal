import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { processSubmission, type SubmissionToProcess } from "../lib/forms/process";
import { FORCEABLE_REASONS } from "../lib/forms/review";
import { sameName } from "../lib/forms/parse";

/**
 * An in-memory stand-in for the few supabase-js calls processSubmission makes
 * on registrations and waivers: select / insert / update with eq / is
 * filters, limit, maybeSingle, single. Enough to run the individual
 * registration path without a database.
 */
type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  let nextId = 1;
  type Result = { data: unknown; error: null };
  class Query {
    private filters: ((r: Row) => boolean)[] = [];
    private op: "select" | "insert" | "update" = "select";
    private payload: Row = {};
    private max = Infinity;
    private mode: "many" | "maybe" | "single" = "many";
    constructor(private table: string) {}
    select() { return this; }
    insert(row: Row) { this.op = "insert"; this.payload = row; return this; }
    update(patch: Row) { this.op = "update"; this.payload = patch; return this; }
    eq(col: string, v: unknown) { this.filters.push((r) => r[col] === v); return this; }
    is(col: string, v: unknown) { this.filters.push((r) => (r[col] ?? null) === v); return this; }
    limit(n: number) { this.max = n; return this; }
    maybeSingle() { this.mode = "maybe"; return this; }
    single() { this.mode = "single"; return this; }
    private run(): unknown {
      const rows = (tables[this.table] ??= []);
      let out: Row[];
      if (this.op === "insert") {
        const row = { id: `${this.table}-${nextId++}`, ...this.payload };
        rows.push(row);
        out = [row];
      } else {
        out = rows.filter((r) => this.filters.every((f) => f(r))).slice(0, this.max);
        if (this.op === "update") out.forEach((r) => Object.assign(r, this.payload));
      }
      if (this.mode === "many") return out;
      if (out.length > 1) throw new Error("more than one row");
      return out[0] ?? null;
    }
    // Awaitable like a supabase-js builder.
    then(ok: (v: Result) => unknown, fail?: (e: unknown) => unknown) {
      return Promise.resolve()
        .then((): Result => ({ data: this.run(), error: null }))
        .then(ok, fail);
    }
  }
  return { from: (t: string) => new Query(t) } as unknown as SupabaseClient;
}

const T = "tournament-1";
const ctx = { registrationMode: "individual" as const, teamSize: { min: 6, max: 12 } };
const sub = (id: string, responses: Record<string, string[]>): SubmissionToProcess => ({
  id,
  tournament_id: T,
  form_type: "registration",
  responses,
  submitted_at: "2027-01-10T18:00:00.000Z",
  received_at: "2027-01-10T18:00:01.000Z",
});
const form = (name: string, email?: string, extra: Record<string, string[]> = {}) => ({
  "姓名 / Legal Name": [name],
  ...(email ? { Email: [email] } : {}),
  ...extra,
});

describe("processSubmission: re-applying a registration", () => {
  it("doesn't insert a second registration for a submission that already wrote one", async () => {
    const tables: Record<string, Row[]> = { registrations: [], waivers: [] };
    const db = fakeDb(tables);
    // No email: the path where nothing else would notice the repeat.
    const s = sub("sub-1", form("王小明", undefined, { 生日: ["1990-06-15"] }));
    expect((await processSubmission(db, s, ctx)).status).toBe("applied");
    // 重新套用 a stuck row, overriding possible_duplicate (skips the twin check).
    const again = await processSubmission(db, s, { ...ctx, overrides: "possible_duplicate" });
    expect(again).toEqual({ status: "applied", detail: "這筆報名已經寫入過" });
    expect(tables.registrations).toHaveLength(1);
  });

  it("a different submission without email still inserts after the admin says 仍要新增", async () => {
    const tables: Record<string, Row[]> = { registrations: [], waivers: [] };
    const db = fakeDb(tables);
    const twin = form("王小明", undefined, { 生日: ["1990-06-15"] });
    await processSubmission(db, sub("sub-1", twin), ctx);
    const second = await processSubmission(db, sub("sub-2", twin), ctx);
    expect(second.status === "needs_review" && second.reason).toBe("possible_duplicate");
    await processSubmission(db, sub("sub-2", twin), { ...ctx, overrides: "possible_duplicate" });
    expect(tables.registrations).toHaveLength(2);
  });
});

describe("processSubmission: an email already registered", () => {
  const registered = (): Record<string, Row[]> => ({
    registrations: [
      { id: "reg-a", tournament_id: T, submission_id: "sub-0", name: "Wang Xiaoming", email: "family@example.com", position: "setter" },
    ],
    waivers: [],
  });

  it("same name (ignoring case and extra spaces) updates the registration as before", async () => {
    const tables = registered();
    const out = await processSubmission(
      fakeDb(tables),
      sub("sub-1", form("  wang   XIAOMING ", "Family@Example.com", { 電話: ["0911"] })),
      ctx,
    );
    expect(out.status).toBe("applied");
    expect(tables.registrations).toHaveLength(1);
    expect(tables.registrations[0]).toMatchObject({ id: "reg-a", phone: "0911", submission_id: "sub-1" });
  });

  it("a different name goes to review as email_shared and changes nothing", async () => {
    const tables = registered();
    const out = await processSubmission(fakeDb(tables), sub("sub-1", form("Wang Meili", "family@example.com")), ctx);
    expect(out.status).toBe("needs_review");
    if (out.status !== "needs_review") return;
    expect(out.reason).toBe("email_shared");
    // Both names, so the admin can tell who is who.
    expect(out.detail).toContain("Wang Xiaoming");
    expect(out.detail).toContain("Wang Meili");
    expect(tables.registrations).toEqual(registered().registrations);
  });

  it("照樣更新 (apply on email_shared) updates the existing registration", async () => {
    const tables = registered();
    const out = await processSubmission(
      fakeDb(tables),
      sub("sub-1", form("Wang Meili", "family@example.com")),
      { ...ctx, overrides: "email_shared" },
    );
    expect(out.status).toBe("applied");
    expect(tables.registrations).toHaveLength(1);
    expect(tables.registrations[0]).toMatchObject({ id: "reg-a", name: "Wang Meili", submission_id: "sub-1" });
  });

  it("a plain retry (processing_error) still stops at email_shared", async () => {
    const tables = registered();
    const out = await processSubmission(
      fakeDb(tables),
      sub("sub-1", form("Wang Meili", "family@example.com")),
      { ...ctx, overrides: "processing_error" },
    );
    expect(out.status === "needs_review" && out.reason).toBe("email_shared");
    expect(tables.registrations[0].name).toBe("Wang Xiaoming");
  });

  it("email_shared is appliable from the review list", () => {
    expect(FORCEABLE_REASONS.has("email_shared")).toBe(true);
  });
});

describe("sameName", () => {
  it("ignores case, outer spaces and repeated inner spaces", () => {
    expect(sameName("Wang  Xiaoming ", "wang xiaoming")).toBe(true);
    expect(sameName("王小明", " 王小明")).toBe(true);
  });
  it("tells different names apart", () => {
    expect(sameName("Wang Xiaoming", "Wang Meili")).toBe(false);
    expect(sameName("WangXiaoming", "Wang Xiaoming")).toBe(false);
  });
});
