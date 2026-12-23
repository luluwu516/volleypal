import { describe, it, expect } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { processSubmission, type SubmissionToProcess } from "../lib/forms/process";
import { FORCEABLE_REASONS } from "../lib/forms/review";
import { sameName } from "../lib/forms/parse";
import { googleResponseId } from "../lib/forms/envelope";

/**
 * An in-memory stand-in for the few supabase-js calls processSubmission makes
 * on registrations, waivers and form_submissions: select / insert / update
 * with eq / neq / is / in / like filters, limit, maybeSingle, single. Enough to run the individual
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
    neq(col: string, v: unknown) { this.filters.push((r) => r[col] !== v); return this; }
    in(col: string, vs: unknown[]) { this.filters.push((r) => vs.includes(r[col])); return this; }
    like(col: string, pattern: string) {
      // SQL LIKE: % any run, _ any one character (the reason callers re-check).
      const re = new RegExp(
        "^" + pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".") + "$",
      );
      this.filters.push((r) => typeof r[col] === "string" && re.test(r[col] as string));
      return this;
    }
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
const sub = (
  id: string,
  responses: Record<string, string[]>,
  key: string | null = null,
  formType: SubmissionToProcess["form_type"] = "registration",
): SubmissionToProcess => ({
  id,
  tournament_id: T,
  form_type: formType,
  responses,
  submitted_at: "2027-01-10T18:00:00.000Z",
  received_at: "2027-01-10T18:00:01.000Z",
  form_response_id: key,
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

describe("processSubmission: edits of one Google response", () => {
  // The stored submissions, keyed as Apps Script keys them.
  const submissions = (...rows: [string, string | null][]) =>
    rows.map(([id, key]) => ({ id, tournament_id: T, form_response_id: key }));

  it("a name change in an edit of the registering response updates directly", async () => {
    const tables: Record<string, Row[]> = {
      form_submissions: submissions(["sub-0", "2_RESP_A:1000"], ["sub-1", "2_RESP_A:2000"]),
      registrations: [{ id: "reg-a", tournament_id: T, submission_id: "sub-0", name: "Wang Xiaomng", email: "w@example.com" }],
      waivers: [],
    };
    const out = await processSubmission(
      fakeDb(tables),
      sub("sub-1", form("Wang Xiaoming", "w@example.com"), "2_RESP_A:2000"),
      ctx,
    );
    expect(out.status).toBe("applied");
    expect(tables.registrations).toHaveLength(1);
    expect(tables.registrations[0]).toMatchObject({ name: "Wang Xiaoming", submission_id: "sub-1" });
  });

  it("another response with the same email and another name is still email_shared", async () => {
    const tables: Record<string, Row[]> = {
      // A different response that registered this email first.
      form_submissions: submissions(["sub-0", "2_RESP-A:1000"], ["sub-1", "2_RESPXA:2000"]),
      registrations: [{ id: "reg-a", tournament_id: T, submission_id: "sub-0", name: "Wang Xiaoming", email: "w@example.com" }],
      waivers: [],
    };
    const out = await processSubmission(fakeDb(tables), sub("sub-1", form("Wang Meili", "w@example.com"), "2_RESPXA:2000"), ctx);
    expect(out.status === "needs_review" && out.reason).toBe("email_shared");
  });

  it("rows brought in from the sheet don't count as one response (their keys share 'sheet:registration')", async () => {
    const tables: Record<string, Row[]> = {
      form_submissions: submissions(["sub-0", "sheet:registration:aaaa"], ["sub-1", "sheet:registration:bbbb"]),
      registrations: [{ id: "reg-a", tournament_id: T, submission_id: "sub-0", name: "Wang Xiaoming", email: "w@example.com" }],
      waivers: [],
    };
    const out = await processSubmission(
      fakeDb(tables),
      sub("sub-1", form("Wang Meili", "w@example.com"), "sheet:registration:bbbb"),
      ctx,
    );
    expect(out.status === "needs_review" && out.reason).toBe("email_shared");
  });

  const waiverForm = (email: string) => ({ 姓名: ["Wang Xiaoming"], Email: [email] });

  it("an edited waiver archives the earlier, unmatched version of the same response", async () => {
    const tables: Record<string, Row[]> = {
      form_submissions: submissions(
        ["w-0", "2_W_A:1000"],
        ["w-x", "2_W_B:1000"],
        // Another response whose id differs from 2_W_A only where 2_W_A has a
        // `_`: LIKE '2_W_A:%' matches it (checked in Postgres), so only the
        // exact re-check keeps it out.
        ["w-y", "2xW_A:1000"],
        ["w-1", "2_W_A:2000"],
      ),
      registrations: [{ id: "reg-a", tournament_id: T, name: "Wang Xiaoming", email: "w@example.com" }],
      waivers: [
        // The typo'd first version: unmatched.
        { id: "old", tournament_id: T, submission_id: "w-0", email: "w@exmaple.com", registration_id: null, archived_at: null },
        // Somebody else's unmatched waiver: untouched.
        { id: "other", tournament_id: T, submission_id: "w-x", email: "x@example.com", registration_id: null, archived_at: null },
        { id: "lookalike", tournament_id: T, submission_id: "w-y", email: "y@example.com", registration_id: null, archived_at: null },
      ],
    };
    const out = await processSubmission(fakeDb(tables), sub("w-1", waiverForm("w@example.com"), "2_W_A:2000", "waiver"), ctx);
    expect(out.status).toBe("applied");
    expect(out.detail).toContain("自動忽略");
    const byId = Object.fromEntries(tables.waivers.map((w) => [w.id, w]));
    expect(byId.old.archived_at).not.toBeNull();
    expect(byId.other.archived_at).toBeNull();
    expect(byId.lookalike.archived_at).toBeNull();
    const fresh = tables.waivers.find((w) => w.submission_id === "w-1")!;
    expect(fresh.registration_id).toBe("reg-a");
    expect(fresh.archived_at ?? null).toBeNull();
  });

  it("a matched earlier version is left alone", async () => {
    const tables: Record<string, Row[]> = {
      form_submissions: submissions(["w-0", "2_W_A:1000"], ["w-1", "2_W_A:2000"]),
      registrations: [{ id: "reg-a", tournament_id: T, name: "Wang Xiaoming", email: "w@example.com" }],
      waivers: [
        { id: "old", tournament_id: T, submission_id: "w-0", email: "w@example.com", registration_id: "reg-a", match_method: "auto_email", archived_at: null },
      ],
    };
    const out = await processSubmission(fakeDb(tables), sub("w-1", waiverForm("w@example.com"), "2_W_A:2000", "waiver"), ctx);
    expect(out.detail).not.toContain("自動忽略");
    expect(tables.waivers.find((w) => w.id === "old")).toMatchObject({ registration_id: "reg-a", archived_at: null });
    expect(tables.waivers.filter((w) => w.registration_id === "reg-a")).toHaveLength(2);
  });
});

describe("googleResponseId", () => {
  it("is the part before the last ':' of an Apps Script key", () => {
    expect(googleResponseId("2_ABaOnud:1799604000000")).toBe("2_ABaOnud");
  });
  it("is null for no key, a sheet-row key, or a key without a time", () => {
    expect(googleResponseId(null)).toBeNull();
    expect(googleResponseId("sheet:registration:0123456789abcdef")).toBeNull();
    expect(googleResponseId("2_ABaOnud")).toBeNull();
  });
});

describe("processSubmission: a submission older than the data it would replace", () => {
  // The registration came from sub-new; sub-old is a missed row that
  // reconciliation brings in later.
  const tables = (current: string | null, waivers: Row[] = []): Record<string, Row[]> => ({
    form_submissions: [{ id: "sub-new", tournament_id: T, submitted_at: current, form_response_id: "2_NEW:1" }],
    registrations: [
      { id: "reg-a", tournament_id: T, submission_id: "sub-new", name: "Wang Xiaoming", email: "w@example.com", position: "setter" },
    ],
    waivers,
  });
  const at = (s: SubmissionToProcess, submitted_at: string | null) => ({ ...s, submitted_at });
  const older = (name = "Wang Xiaoming") =>
    at(sub("sub-old", form(name, "w@example.com", { 位置: ["libero"] }), "sheet:registration:aaaa"), "2027-01-05T18:00:00.000Z");

  it("doesn't overwrite the registration or its submission_id, and says why", async () => {
    const t = tables("2027-02-10T18:00:00.000Z");
    const out = await processSubmission(fakeDb(t), older(), ctx);
    expect(out.status).toBe("applied");
    expect(out.detail).toContain("這筆比既有報名的送出舊");
    expect(out.detail).toContain("沒有覆蓋");
    expect(t.registrations[0]).toMatchObject({ position: "setter", submission_id: "sub-new" });
  });

  it("isn't stopped at email_shared either: an older send never overwrites, whatever the name", async () => {
    const t = tables("2027-02-10T18:00:00.000Z");
    const out = await processSubmission(fakeDb(t), older("Wang Meili"), ctx);
    expect(out.status).toBe("applied");
    expect(t.registrations[0]).toMatchObject({ name: "Wang Xiaoming", submission_id: "sub-new" });
  });

  it("still attaches an unmatched waiver with the same email", async () => {
    const t = tables("2027-02-10T18:00:00.000Z", [
      { id: "w", tournament_id: T, email: "w@example.com", registration_id: null, archived_at: null },
    ]);
    const out = await processSubmission(fakeDb(t), older(), ctx);
    expect(out.detail).toContain("配對 1 份 waiver");
    expect(t.waivers[0].registration_id).toBe("reg-a");
  });

  it("a newer submission updates as before", async () => {
    const t = tables("2027-01-01T18:00:00.000Z");
    const out = await processSubmission(fakeDb(t), older(), ctx);
    expect(out.status).toBe("applied");
    expect(t.registrations[0]).toMatchObject({ position: "libero", submission_id: "sub-old" });
  });

  it("without a time on either side, updates as before", async () => {
    const noCurrent = tables(null);
    await processSubmission(fakeDb(noCurrent), older(), ctx);
    expect(noCurrent.registrations[0]).toMatchObject({ position: "libero", submission_id: "sub-old" });

    const noIncoming = tables("2027-02-10T18:00:00.000Z");
    await processSubmission(fakeDb(noIncoming), at(older(), null), ctx);
    expect(noIncoming.registrations[0]).toMatchObject({ position: "libero", submission_id: "sub-old" });
  });

  describe("team form", () => {
    const teamForm = {
      隊伍名稱: ["排球好朋友"],
      隊長姓名: ["王小明"],
      "隊長 Email": ["cap@example.com"],
      "隊員 2 姓名": ["李大華"],
      "隊員 2 Email": ["lee@example.com"],
    };
    // apply_team_submission is SQL; here it answers as it does for a
    // roster that duplicates team-1.
    const withRpc = (t: Record<string, Row[]>) => ({
      ...fakeDb(t),
      rpc: async () => ({
        data: { status: "needs_review", reason: "duplicate_team", team_id: "team-1", detail: "已有隊伍「排球好朋友」" },
        error: null,
      }),
    }) as unknown as SupabaseClient;
    const teamTables = (current: string): Record<string, Row[]> => ({
      form_submissions: [{ id: "sub-new", tournament_id: T, submitted_at: current }],
      teams: [{ id: "team-1", tournament_id: T, submission_id: "sub-new" }],
    });
    const teamCtx = { ...ctx, registrationMode: "team" as const };
    const oldRoster = at(sub("sub-old", teamForm, null, "team_registration"), "2027-01-05T18:00:00.000Z");

    it("an older roster stays duplicate_team, marked as older with both times", async () => {
      const out = await processSubmission(withRpc(teamTables("2027-02-10T18:00:00.000Z")), oldRoster, teamCtx);
      expect(out.status === "needs_review" && out.reason).toBe("duplicate_team");
      // 2027-01-05T18:00Z = 10:00 in Los Angeles; 2027-02-10T18:00Z = 10:00.
      expect(out.detail).toContain("這份名單比目前的隊伍名單舊（送出時間 2027/01/05 10:00，目前名單 2027/02/10 10:00）");
      expect(out.detail).toContain("已有隊伍「排球好朋友」");
    });

    it("a newer roster is plain duplicate_team", async () => {
      const out = await processSubmission(withRpc(teamTables("2027-01-01T18:00:00.000Z")), oldRoster, teamCtx);
      expect(out.status === "needs_review" && out.reason).toBe("duplicate_team");
      expect(out.detail).not.toContain("比目前的隊伍名單舊");
    });
  });
});
