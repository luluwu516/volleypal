import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { redactBackup, PII_KEYS } from "../lib/archive/redact";
import { upgradeBackup, UPGRADES, CURRENT_FORMAT_VERSION } from "../lib/archive/upgrade";
import { v1ToV2, parseV1Source } from "../lib/archive/v1";
import { loadArchive, type Archive } from "../lib/archive/load";
import { finalPlacements } from "../lib/ranking-helpers";
import { groupTeamIds, standingsForGroup } from "../lib/ranking-helpers";
import { FORMAT_VERSION } from "../lib/backup";
import { SourceSchema } from "../lib/tournamentFormat";
import type { RankOptions } from "../lib/ranking";
import { DATA_TABLES } from "../lib/backup";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ArchiveView } from "../app/admin/archive/_components/ArchiveView";
import { readSchema } from "./sqlSchema";

const fixture = (name: string) => readFileSync(join(__dirname, "fixtures", name), "utf8");
const V1_TEXT = fixture("backup-2026-v1.json");
const V2_TEXT = fixture("backup-v2-team.json");
const v1Raw = () => JSON.parse(V1_TEXT) as Record<string, unknown>;
const v2Raw = () => JSON.parse(V2_TEXT) as Record<string, unknown>;

function load(text: string): Archive {
  const r = loadArchive(text);
  if (!r.ok) throw new Error(r.error);
  return r.archive;
}

/** Places as team names: [[1], ["A"]], [[3, 4], ["B", "C"]] … */
function placesByName(a: Archive) {
  const name = (id: string) => a.teams.find((t) => t.id === id)?.name ?? id;
  return finalPlacements(a.matches, a.sets, a.rank).map((p) => ({
    places: p.places,
    teams: p.teamIds.map(name).sort(),
  }));
}

/** Knockout slots whose group_rank source disagrees with the standings. */
function seedingMismatches(a: Archive, opts: RankOptions) {
  const standings = Object.fromEntries(
    Object.entries(groupTeamIds(a.matches)).map(([g, ids]) => [
      g,
      standingsForGroup(a.matches, a.sets, g, ids, opts).map((s) => s.teamId),
    ]),
  );
  let checked = 0;
  let wrong = 0;
  for (const m of a.matches.filter((m) => m.stage === "knockout")) {
    for (const [from, team] of [[m.team_a_from, m.team_a_id], [m.team_b_from, m.team_b_id]] as const) {
      if (from?.type !== "group_rank") continue;
      checked++;
      if (standings[from.group][from.rank - 1] !== team) wrong++;
    }
  }
  return { checked, wrong };
}

// ---------------------------------------------------------------------------
// Privacy: phone, email and birthday never get past the first step.
// ---------------------------------------------------------------------------

describe("redaction (the first thing done to a file)", () => {
  // The fixtures are already scrubbed, so plant PII to prove it's removed.
  function withPii(raw: Record<string, unknown>) {
    const regs = raw.registrations as Record<string, unknown>[];
    regs.forEach((r, i) => {
      r.phone = `626-555-${String(1000 + i)}`;
      r.email = `planted${i}@example.org`;
      r.birthday = `1990-01-${String((i % 28) + 1).padStart(2, "0")}`;
      r.raw_form_payload = { "電話 Phone": [`626-555-${1000 + i}`], "Email": [`planted${i}@example.org`] };
    });
    return raw;
  }

  it("drops the PII keys everywhere and every free-form blob", () => {
    const out = redactBackup(withPii(v1Raw()));
    const text = JSON.stringify(out);
    for (const k of PII_KEYS) expect(text).not.toContain(`"${k}"`);
    expect(text).not.toContain("626-555-");
    expect(text).not.toContain("planted");
    expect(text).not.toContain("raw_form_payload");
  });

  it("keeps only the tables the viewer shows", () => {
    const out = redactBackup(withPii(v2Raw()));
    expect(Object.keys(out).sort()).toEqual(
      ["exported_at", "format_version", "match_sets", "matches", "registrations", "team_members", "teams", "tournament"].sort(),
    );
    // form_submissions (answers, review notes quoting emails), waivers,
    // announcements (free text) never reach the viewer.
    const text = JSON.stringify(out);
    expect(text).not.toContain("@example");
  });

  it("the loaded archive carries no PII either way", () => {
    for (const raw of [withPii(v1Raw()), withPii(v2Raw())]) {
      const a = load(JSON.stringify(raw));
      const text = JSON.stringify(a);
      expect(text).not.toContain("626-555-");
      expect(text).not.toContain("planted");
      expect(text).not.toContain("1990-01-");
      for (const k of PII_KEYS) expect(text).not.toContain(`"${k}"`);
    }
  });

  it("every registration column of the current schema is either safe or known PII", () => {
    // Read from the migrations, not a fixture: a migration that adds a
    // registrations column fails this until someone decides whether it's PII
    // (add to PII_KEYS) or safe to keep (add here).
    const SAFE = [
      "id", "tournament_id", "submission_id", "name", "preferred_name", "gender", "position",
      "skill_level", "mbti", "blood_type", "is_taiwanese", "is_active", "confirmed_by",
      "confirmed_at", "created_at",
    ];
    const keys = readSchema().get("registrations")!;
    expect(keys).toContain("email");
    for (const k of keys) {
      expect(SAFE.includes(k) || (PII_KEYS as readonly string[]).includes(k), k).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Version chain
// ---------------------------------------------------------------------------

describe("upgrade chain", () => {
  it("has one step for every version below the current one", () => {
    expect(CURRENT_FORMAT_VERSION).toBe(FORMAT_VERSION);
    for (let v = 1; v < CURRENT_FORMAT_VERSION; v++) expect(typeof UPGRADES[v]).toBe("function");
  });

  it("no format_version = v1; the current version passes through", () => {
    const r1 = upgradeBackup(v1Raw());
    expect(r1.ok && r1.fromVersion).toBe(1);
    const r2 = upgradeBackup(v2Raw());
    expect(r2.ok && r2.fromVersion).toBe(2);
    if (r2.ok) expect(r2.backup).toEqual({ ...v2Raw() });
  });

  it("refuses versions it doesn't know, with a reason", () => {
    const newer = upgradeBackup({ ...v2Raw(), format_version: 3 });
    expect(newer.ok).toBe(false);
    if (!newer.ok) expect(newer.error).toMatch(/版本 3/);
    for (const bad of ["2", 0, 1.5, -1, null]) {
      const r = upgradeBackup({ ...v2Raw(), format_version: bad });
      expect(r.ok, String(bad)).toBe(false);
    }
  });
});

describe("loadArchive: files that aren't a usable backup", () => {
  const err = (text: string) => {
    const r = loadArchive(text);
    expect(r.ok).toBe(false);
    return r.ok ? "" : r.error;
  };

  it("explains instead of throwing", () => {
    expect(err("not json")).toMatch(/JSON/);
    expect(err("[1,2]")).toMatch(/備份/);
    expect(err(JSON.stringify({ teams: [] }))).toMatch(/tournament/);
    expect(err(JSON.stringify({ ...v2Raw(), format_version: 9 }))).toMatch(/版本 9/);
    const broken = v2Raw();
    (broken.matches as Record<string, unknown>[])[2].stage = "semi";
    expect(err(JSON.stringify(broken))).toMatch(/matches 第 3 筆/);
    const notArray = v1Raw();
    notArray.teams = "oops";
    expect(err(JSON.stringify(notArray))).toMatch(/teams/);
  });

  it("a backup taken before any schedule loads with empty results", () => {
    const raw = v1Raw();
    raw.matches = [];
    raw.match_sets = [];
    const a = load(JSON.stringify(raw));
    expect(a.matches).toEqual([]);
    expect(finalPlacements(a.matches, a.sets)).toEqual([]);
  });

  it("tables missing from an old file count as empty", () => {
    const raw = v1Raw();
    delete raw.team_members;
    delete raw.match_sets;
    const a = load(JSON.stringify(raw));
    expect(a.members).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// v1 → v2
// ---------------------------------------------------------------------------

describe("v1 source strings", () => {
  it("reads every wording v1 ever stored", () => {
    expect(parseV1Source("A 組 #1")).toEqual({ type: "group_rank", group: "A", rank: 1 });
    expect(parseV1Source("Group B #4")).toEqual({ type: "group_rank", group: "B", rank: 4 });
    expect(parseV1Source("Gold Semi 1 W")).toEqual({ type: "winner", tier: "gold", round: "semifinal", slot: 1 });
    expect(parseV1Source("Gold Semi 2 L")).toEqual({ type: "loser", tier: "gold", round: "semifinal", slot: 2 });
    expect(parseV1Source("Silver Semi 2 W")).toEqual({ type: "winner", tier: "silver", round: "semifinal", slot: 2 });
    expect(parseV1Source("準決賽 1 勝者")).toEqual({ type: "winner", tier: "gold", round: "semifinal", slot: 1 });
    expect(parseV1Source("準決賽 2 敗者")).toEqual({ type: "loser", tier: "gold", round: "semifinal", slot: 2 });
    expect(parseV1Source("5-8 準決賽 1 敗者")).toEqual({ type: "loser", tier: "silver", round: "semifinal", slot: 1 });
    expect(parseV1Source(" A 組 #2 ")).toEqual({ type: "group_rank", group: "A", rank: 2 });
  });

  it("anything else is null (the converter falls back to the derived format)", () => {
    for (const s of [null, "", "TBD", "C 組 #1", "Bronze Semi 1 W", "準決賽 3 勝者"]) {
      expect(parseV1Source(s)).toBeNull();
    }
  });
});

/** A minimal v1 backup: 2 groups of `size`, knockout rows as v1 generated them. */
function v1Backup(opts: {
  size: number;
  skip?: { third?: boolean; silver?: boolean; silverThird?: boolean };
  knockout: { phase: string; a: string | null; b: string | null }[];
}) {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const teams = Array.from({ length: opts.size * 2 }, (_, i) => ({ id: id(100 + i), name: `T${i}` }));
  const matches: Record<string, unknown>[] = [];
  let n = 0;
  ["A", "B"].forEach((g, gi) => {
    const ids = teams.slice(gi * opts.size, (gi + 1) * opts.size).map((t) => t.id);
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++)
        matches.push({
          id: id(500 + n), phase: "group", group_label: g, team_a_id: ids[i], team_b_id: ids[j],
          team_a_source: null, team_b_source: null, status: "pending",
          scheduled_at: `2026-11-14T${String(9 + (n++ % 8)).padStart(2, "0")}:00:00Z`, court: 1 + (n % 2),
        });
  });
  opts.knockout.forEach((k, i) =>
    matches.push({
      id: id(900 + i), phase: k.phase, group_label: null, team_a_id: null, team_b_id: null,
      team_a_source: k.a, team_b_source: k.b, status: "pending",
      scheduled_at: `2026-11-14T20:00:00Z`, court: 1 + (i % 2),
    }),
  );
  return {
    exported_at: "2026-11-15T00:00:00Z",
    tournament: {
      id: id(1), name: "測試盃", year: 2026, mode: "classic", num_teams: opts.size * 2, group_rounds: 1,
      skip_third_place: opts.skip?.third ?? false,
      skip_silver_bracket: opts.skip?.silver ?? false,
      skip_silver_third_place: opts.skip?.silverThird ?? false,
      max_non_taiwanese: 10, grouping_strategy: "zodiac_mixed",
    },
    teams, team_members: [], registrations: [], matches, match_sets: [], announcements: [], pending_waivers: [],
  } as Record<string, unknown>;
}

const pos = (m: Record<string, unknown>) =>
  m.stage === "group" ? `group ${m.group_label} ${m.slot}` : `${m.tier} ${m.round} ${m.slot}`;

describe("v1 → v2: matches", () => {
  it("maps every v1 phase to stage / tier / round / slot (8 teams, Chinese sources)", () => {
    const out = v1ToV2(
      v1Backup({
        size: 4,
        knockout: [
          // Out of order on purpose: slots come from the sources, not row order.
          { phase: "semifinal", a: "B 組 #1", b: "A 組 #2" },
          { phase: "semifinal", a: "A 組 #1", b: "B 組 #2" },
          { phase: "silver_semifinal", a: "A 組 #3", b: "B 組 #4" },
          { phase: "silver_semifinal", a: "B 組 #3", b: "A 組 #4" },
          { phase: "final", a: "準決賽 1 勝者", b: "準決賽 2 勝者" },
          { phase: "third_place", a: "準決賽 1 敗者", b: "準決賽 2 敗者" },
          { phase: "silver_final", a: "5-8 準決賽 1 勝者", b: "5-8 準決賽 2 勝者" },
          { phase: "silver_third_place", a: "5-8 準決賽 1 敗者", b: "5-8 準決賽 2 敗者" },
        ],
      }),
    );
    const ko = (out.matches as Record<string, unknown>[]).filter((m) => m.stage === "knockout");
    expect(ko.map(pos)).toEqual([
      "gold semifinal 2", "gold semifinal 1", "silver semifinal 1", "silver semifinal 2",
      "gold final 1", "gold third_place 1", "silver final 1", "silver third_place 1",
    ]);
    expect(ko[1].team_a_from).toEqual({ type: "group_rank", group: "A", rank: 1 });
    expect(ko[0].team_b_from).toEqual({ type: "group_rank", group: "A", rank: 2 });
    expect(ko[7].team_b_from).toEqual({ type: "loser", tier: "silver", round: "semifinal", slot: 2 });
    for (const m of out.matches as Record<string, unknown>[]) {
      expect(m).not.toHaveProperty("phase");
      expect(m).not.toHaveProperty("team_a_source");
      expect(m).not.toHaveProperty("team_b_source");
      expect(m.referee_from).toBeNull();
      if (m.stage === "knockout") {
        expect(m.group_label).toBeNull();
        expect(SourceSchema.safeParse(m.team_a_from).success).toBe(true);
        expect(SourceSchema.safeParse(m.team_b_from).success).toBe(true);
      } else {
        expect(m.tier).toBeNull();
        expect(m.round).toBeNull();
      }
    }
  });

  it("reads the old English sources the same way", () => {
    const out = v1ToV2(
      v1Backup({
        size: 4,
        knockout: [
          { phase: "semifinal", a: "Group A #1", b: "Group B #2" },
          { phase: "semifinal", a: "Group B #1", b: "Group A #2" },
          { phase: "final", a: "Gold Semi 1 W", b: "Gold Semi 2 W" },
          { phase: "third_place", a: "Gold Semi 1 L", b: "Gold Semi 2 L" },
          { phase: "silver_semifinal", a: "Group A #3", b: "Group B #4" },
          { phase: "silver_semifinal", a: "Group B #3", b: "Group A #4" },
          { phase: "silver_final", a: "Silver Semi 1 W", b: "Silver Semi 2 W" },
        ],
      }),
    );
    const ko = (out.matches as Record<string, unknown>[]).filter((m) => m.stage === "knockout");
    expect(ko.map(pos)).toEqual([
      "gold semifinal 1", "gold semifinal 2", "gold final 1", "gold third_place 1",
      "silver semifinal 1", "silver semifinal 2", "silver final 1",
    ]);
    expect(ko[3].team_a_from).toEqual({ type: "loser", tier: "gold", round: "semifinal", slot: 1 });
    expect(ko[6].team_b_from).toEqual({ type: "winner", tier: "silver", round: "semifinal", slot: 2 });
  });

  it("6 teams: the single 5-6 match is the silver tier's final", () => {
    const out = v1ToV2(
      v1Backup({
        size: 3,
        knockout: [
          { phase: "semifinal", a: "A 組 #1", b: "B 組 #2" },
          { phase: "semifinal", a: "B 組 #1", b: "A 組 #2" },
          { phase: "silver_final", a: "A 組 #3", b: "B 組 #3" },
          { phase: "final", a: "準決賽 1 勝者", b: "準決賽 2 勝者" },
        ],
      }),
    );
    const ko = (out.matches as Record<string, unknown>[]).filter((m) => m.stage === "knockout");
    expect(ko[2]).toMatchObject({
      tier: "silver", round: "final", slot: 1,
      team_a_from: { type: "group_rank", group: "A", rank: 3 },
      team_b_from: { type: "group_rank", group: "B", rank: 3 },
    });
  });

  it("unreadable or missing sources fall back to what that position takes in the derived format", () => {
    const out = v1ToV2(
      v1Backup({
        size: 4,
        knockout: [
          { phase: "semifinal", a: null, b: null },
          { phase: "semifinal", a: "???", b: null },
          { phase: "final", a: "winner of semi 1", b: null },
        ],
      }),
    );
    const ko = (out.matches as Record<string, unknown>[]).filter((m) => m.stage === "knockout");
    // No readable source: slots follow row order.
    expect(ko.map(pos)).toEqual(["gold semifinal 1", "gold semifinal 2", "gold final 1"]);
    expect(ko[0].team_a_from).toEqual({ type: "group_rank", group: "A", rank: 1 });
    expect(ko[1].team_b_from).toEqual({ type: "group_rank", group: "A", rank: 2 });
    expect(ko[2].team_a_from).toEqual({ type: "winner", tier: "gold", round: "semifinal", slot: 1 });
  });

  it("group matches get 1-based slots in schedule order within each group", () => {
    const out = v1ToV2(v1Backup({ size: 4, knockout: [] }));
    const group = (out.matches as Record<string, unknown>[]).filter((m) => m.stage === "group");
    for (const g of ["A", "B"]) {
      const rows = group.filter((m) => m.group_label === g);
      const sorted = [...rows].sort((x, y) =>
        String(x.scheduled_at).localeCompare(String(y.scheduled_at)) || Number(x.court) - Number(y.court),
      );
      expect(sorted.map((m) => m.slot)).toEqual([1, 2, 3, 4, 5, 6]);
    }
  });
});

describe("v1 → v2: tournament, registrations, waivers", () => {
  it("skip_* switches become tier_options, storing only what differs from the default", () => {
    const opts = (skip: { third?: boolean; silver?: boolean; silverThird?: boolean }) =>
      (v1ToV2(v1Backup({ size: 4, skip, knockout: [] })).tournament as Record<string, unknown>).tier_options;
    expect(opts({})).toEqual([]);
    expect(opts({ third: true })).toEqual([{ tier: "gold", third_place: false }]);
    expect(opts({ silverThird: true })).toEqual([{ tier: "silver", third_place: false }]);
    expect(opts({ silver: true })).toEqual([{ tier: "silver", play: false }]);
    expect(opts({ third: true, silver: true, silverThird: true })).toEqual([
      { tier: "gold", third_place: false },
      { tier: "silver", play: false },
    ]);
  });

  it("tournament gains the v2 columns with v1's meaning", () => {
    const t = v1ToV2(v1Raw()).tournament as Record<string, unknown>;
    expect(t).toMatchObject({
      registration_mode: "individual",
      num_groups: 2,
      non_taiwanese_scope: "tournament",
      max_non_taiwanese: 10,
      day_starts_at: null,
      registration_sheet_id: null,
      waiver_sheet_id: null,
    });
    for (const k of ["skip_third_place", "skip_silver_bracket", "skip_silver_third_place"]) {
      expect(t).not.toHaveProperty(k);
    }
  });

  it("waiver_signed_at and pending_waivers become waivers; v1-only columns go", () => {
    const raw = v1Raw();
    const regs = raw.registrations as Record<string, unknown>[];
    const signed = regs.filter((r) => r.waiver_signed_at);
    const out = v1ToV2(raw);
    const waivers = out.waivers as Record<string, unknown>[];
    expect(waivers).toHaveLength(signed.length + (raw.pending_waivers as unknown[]).length);
    const matched = waivers.filter((w) => w.registration_id);
    expect(matched).toHaveLength(signed.length);
    for (const w of matched) {
      const r = regs.find((x) => x.id === w.registration_id)!;
      expect(w).toMatchObject({ match_method: "auto_email", signed_at: r.waiver_signed_at, name: r.name });
    }
    for (const w of waivers.filter((w) => !w.registration_id)) {
      expect(w.match_method).toBeNull();
      expect(w.signed_at).toBeTruthy();
    }
    expect(new Set(waivers.map((w) => w.id)).size).toBe(waivers.length);
    expect(out).not.toHaveProperty("pending_waivers");
    for (const r of out.registrations as Record<string, unknown>[]) {
      expect(r).not.toHaveProperty("waiver_signed_at");
      expect(r).not.toHaveProperty("raw_form_payload");
      expect(r).toMatchObject({ blood_type: null, submission_id: null });
    }
    expect(out.format_version).toBe(2);
    expect(out.form_submissions).toEqual([]);
  });

  it("every converted row has exactly the columns of the current schema", () => {
    // The schema from the migrations rather than the v2 fixture, which is
    // frozen at the day it was made (it predates tie_orders and the logo).
    const out = v1ToV2(v1Raw());
    const schema = readSchema();
    const sorted = (xs: string[]) => [...xs].sort();
    const cols = (rows: unknown) => sorted([...new Set((rows as Record<string, unknown>[]).flatMap(Object.keys))]);
    expect(sorted(Object.keys(out.tournament as object))).toEqual(sorted(schema.get("tournaments")!));
    for (const table of DATA_TABLES) {
      const rows = out[table] as unknown[];
      expect(Array.isArray(rows), table).toBe(true);
      if (rows.length > 0) expect(cols(rows), table).toEqual(sorted(schema.get(table)!));
    }
    expect(sorted(Object.keys(out).filter((k) => !k.startsWith("exported_")))).toEqual(
      sorted(["format_version", "tournament", ...DATA_TABLES]),
    );
  });
});

// ---------------------------------------------------------------------------
// The two fixtures, end to end
// ---------------------------------------------------------------------------

describe("2026 SoCal (v1 fixture, individual mode)", () => {
  const a = load(V1_TEXT);

  it("loads as a v1 individual-mode tournament with skill levels", () => {
    expect(a.formatVersion).toBe(1);
    expect(a.tournament).toMatchObject({ year: 2026, registration_mode: "individual" });
    expect(a.teams).toHaveLength(8);
    expect(a.members.length).toBe(59);
    // Skill levels come through unchanged, member by member.
    const regs = v1Raw().registrations as { id: string; skill_level: number | null }[];
    for (const m of a.members) expect(m.skill_level).toBe(regs.find((r) => r.id === m.id)!.skill_level);
    expect(a.members.some((m) => m.skill_level != null)).toBe(true);
  });

  it("is ranked by that year's rule (v1: total points), not D24", () => {
    expect(a.rank.rule).toBe("v1");
  });

  it("group standings by that rule agree with who was seeded into each knockout slot", () => {
    expect(seedingMismatches(a, a.rank)).toEqual({ checked: 8, wrong: 0 });
  });

  it("D24 would have seeded 6 of the 8 slots differently (why the archive keeps v1)", () => {
    // Every tie on wins in 2026 was two teams, and head-to-head reverses
    // three of the four pairs: A3/A4, B1/B2, B3/B4.
    expect(seedingMismatches(a, { rule: "d24" })).toEqual({ checked: 8, wrong: 6 });
  });

  it("places match 2026's real results", () => {
    expect(placesByName(a)).toEqual([
      { places: [1, 1], teams: ["滷肉飯隊"] },
      { places: [2, 2], teams: ["閃電隊"] },
      { places: [3, 4], teams: ["珍奶隊", "鳳梨酥隊"].sort() },
      { places: [5, 5], teams: ["芒果冰隊"] },
      { places: [6, 6], teams: ["海鷗隊"] },
      { places: [7, 8], teams: ["山貓隊", "颱風隊"].sort() },
    ]);
  });
});

describe("v2 fixture (team mode, 4 groups of 3, bronze without a 3rd-place match)", () => {
  const a = load(V2_TEXT);

  it("loads as a v2 team-mode tournament", () => {
    expect(a.formatVersion).toBe(2);
    expect(a.tournament).toMatchObject({ registration_mode: "team", num_groups: 4 });
    expect(a.teams).toHaveLength(12);
    expect(Object.keys(groupTeamIds(a.matches))).toEqual(["A", "B", "C", "D"]);
  });

  it("is ranked by D24, and its standings agree with the knockout seeding", () => {
    expect(a.rank.rule).toBe("d24");
    expect(seedingMismatches(a, a.rank)).toEqual({ checked: 12, wrong: 0 });
  });

  it("places follow the scripted results (seed 2 upsets seed 1 in the final)", () => {
    expect(placesByName(a)).toEqual([
      { places: [1, 1], teams: ["測試隊 02"] },
      { places: [2, 2], teams: ["測試隊 01"] },
      { places: [3, 3], teams: ["測試隊 03"] },
      { places: [4, 4], teams: ["測試隊 04"] },
      { places: [5, 5], teams: ["測試隊 05"] },
      { places: [6, 6], teams: ["測試隊 06"] },
      { places: [7, 7], teams: ["測試隊 07"] },
      { places: [8, 8], teams: ["測試隊 08"] },
      { places: [9, 9], teams: ["測試隊 09"] },
      { places: [10, 10], teams: ["測試隊 10"] },
      { places: [11, 12], teams: ["測試隊 11", "測試隊 12"] },
    ]);
  });

  it("captains are marked; team mode shows no skill", () => {
    const captains = a.members.filter((m) => m.is_captain);
    expect(captains).toHaveLength(12);

    // Give every player a skill of 7 so there is something to leak, then
    // render the teams tab in both modes: individual mode is the control.
    const render = (mode: "team" | "individual") => {
      const raw = v2Raw();
      for (const r of raw.registrations as Record<string, unknown>[]) r.skill_level = 7;
      (raw.tournament as Record<string, unknown>).registration_mode = mode;
      return renderToStaticMarkup(createElement(ArchiveView, { archive: load(JSON.stringify(raw)), file: "x.json" }));
    };
    const individual = render("individual");
    expect(individual).toContain("平均 7.0");
    expect(individual).toMatch(/>7<\/span>/);
    const team = render("team");
    expect(team).not.toContain("平均");
    expect(team).not.toMatch(/>7<\/span>/);
  });
});

// ---------------------------------------------------------------------------
// finalPlacements on hand-built brackets (the parts fixtures don't reach)
// ---------------------------------------------------------------------------

describe("finalPlacements", () => {
  it("lists nothing for a tier whose final isn't finished", () => {
    const a = load(V1_TEXT);
    const matches = a.matches.map((m) =>
      m.stage === "knockout" && m.tier === "gold" && m.round === "final" ? { ...m, status: "live" as const } : m,
    );
    const places = finalPlacements(matches, a.sets);
    expect(places.some((p) => p.places[0] <= 4)).toBe(false);
    expect(places.some((p) => p.places[0] === 5)).toBe(true);
  });

  it("a canceled third-place match ties the semifinal losers", () => {
    const a = load(V2_TEXT);
    const matches = a.matches.map((m) =>
      m.stage === "knockout" && m.tier === "gold" && m.round === "third_place" ? { ...m, status: "canceled" as const } : m,
    );
    const p = finalPlacements(matches, a.sets).find((x) => x.places[0] === 3)!;
    expect(p.places).toEqual([3, 4]);
    expect(p.teamIds).toHaveLength(2);
  });

  it("an unplayed tier is placed on group record once the groups are done", () => {
    const a = load(V1_TEXT);
    // Drop the silver bracket: v1 with 不打排位賽.
    const matches = a.matches.filter((m) => !(m.stage === "knockout" && m.tier === "silver"));
    const places = finalPlacements(matches, a.sets).filter((p) => p.places[0] >= 5);
    expect(places.map((p) => p.places)).toEqual([[5, 5], [6, 6], [7, 7], [8, 8]]);
  });
});

// ---------------------------------------------------------------------------
// That year's theme color and logo (D25)
// ---------------------------------------------------------------------------

describe("branding", () => {
  const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).toString("base64");
  const withBranding = (theme: unknown, logos: unknown) => {
    const raw = v2Raw();
    (raw.tournament as Record<string, unknown>).theme_color = theme;
    raw.tournament_logos = logos;
    return JSON.stringify(raw);
  };
  const tid = () => (v2Raw().tournament as { id: string }).id;

  it("files from before branding existed show the default orange and no logo", () => {
    for (const text of [V1_TEXT, V2_TEXT]) {
      const a = load(text);
      expect(a.theme).toBe("orange");
      expect(a.logo).toBeNull();
    }
  });

  it("shows the file's own color and logo", () => {
    const a = load(withBranding("teal", [{ tournament_id: tid(), mime: "image/png", data: PNG_B64 }]));
    expect(a.theme).toBe("teal");
    expect(a.logo).toBe(`data:image/png;base64,${PNG_B64}`);
  });

  it("the logo table survives redaction; an unknown color or a bad logo only loses the branding", () => {
    expect(Object.keys(redactBackup(JSON.parse(withBranding("teal", []))))).toContain("tournament_logos");
    const svg = Buffer.from("<svg/>").toString("base64");
    const a = load(withBranding("chartreuse", [{ tournament_id: tid(), mime: "image/svg+xml", data: svg }]));
    expect(a.theme).toBe("orange");
    expect(a.logo).toBeNull();
    expect(load(withBranding("teal", "not a list")).logo).toBeNull();
  });
});
