/**
 * A backup file's text → what the archive viewer shows (D5). Runs in the
 * browser; nothing is uploaded or written.
 *
 * Order matters: redact first (lib/archive/redact), so the upgrade chain,
 * the validation and every component after it only ever see a file without
 * phone, email, birthday or raw form answers.
 *
 * Every way a file can be wrong comes back as { ok: false, error } in words
 * an organizer can act on; the page shows it instead of breaking.
 */

import { z } from "zod";
import type { Match, MatchSet, Registration, Team, Tournament } from "../db/types";
import { SourceSchema, TIERS, KNOCKOUT_ROUNDS } from "../tournamentFormat";
import { redactBackup } from "./redact";
import { upgradeBackup } from "./upgrade";
import type { RankOptions } from "../ranking";
import { tieOrdersOf } from "../tieOrders";
import { themeOf, type ThemeKey } from "../theme";
import { logoDataUrl } from "../logo";

/** A team member as the viewer has it: no phone, email or birthday at all. */
export type ArchiveMember = Pick<
  Registration,
  "id" | "name" | "preferred_name" | "position" | "skill_level" | "gender"
> & { team_id: string; is_captain: boolean };

export type ArchiveTournament = Pick<
  Tournament,
  "name" | "year" | "match_day_date" | "registration_mode" | "num_groups" | "num_teams"
>;

export interface Archive {
  /** The file's own version, before upgrading: 1 = 2026. */
  formatVersion: number;
  /** How to rank its pools: version 1 by that year's rule (v1), which is
   *  what seeded its knockout; later ones by D24 with their tie orders. */
  rank: RankOptions;
  /** That year's theme color and logo (D25). Files from before D25 have
   *  neither: the default orange and no logo. */
  theme: ThemeKey;
  /** A data: URL, or null. */
  logo: string | null;
  exportedAt: string | null;
  tournament: ArchiveTournament;
  teams: Team[];
  members: ArchiveMember[];
  matches: Match[];
  sets: MatchSet[];
}

export type LoadResult = { ok: true; archive: Archive } | { ok: false; error: string };

const TABLES = ["teams", "team_members", "registrations", "matches", "match_sets"] as const;

const id = z.string().min(1);
const nullable = <T extends z.ZodType>(s: T) => s.nullable().optional().transform((v) => v ?? null);
/** A malformed source only loses its label, not the page. */
const source = z.unknown().transform((v) => {
  const r = SourceSchema.safeParse(v);
  return r.success ? r.data : null;
});

const Schema = z.object({
  tournament: z.looseObject({
    name: z.string(),
    year: z.number().int(),
    match_day_date: nullable(z.string()),
    registration_mode: z.enum(["individual", "team"]),
    num_groups: nullable(z.number().int()),
    num_teams: nullable(z.number().int()),
  }),
  teams: z.array(z.looseObject({ id, name: z.string(), color: nullable(z.string()), captain_registration_id: nullable(z.string()) })),
  team_members: z.array(z.looseObject({ team_id: id, registration_id: id })),
  registrations: z.array(
    z.looseObject({
      id,
      name: z.string(),
      preferred_name: nullable(z.string()),
      position: nullable(z.string()),
      skill_level: nullable(z.number()),
      gender: nullable(z.string()),
    }),
  ),
  matches: z.array(
    z.looseObject({
      id,
      stage: z.enum(["group", "knockout"]),
      group_label: nullable(z.string()),
      tier: nullable(z.enum(TIERS)),
      round: nullable(z.enum(KNOCKOUT_ROUNDS)),
      slot: z.number().int(),
      court: nullable(z.number()),
      scheduled_at: nullable(z.string()),
      team_a_id: nullable(z.string()),
      team_b_id: nullable(z.string()),
      team_a_from: source,
      team_b_from: source,
      referee_team_id: nullable(z.string()),
      referee_from: source,
      winner_team_id: nullable(z.string()),
      status: z.enum(["pending", "live", "finished", "canceled"]),
    }),
  ),
  match_sets: z.array(
    z.looseObject({ match_id: id, set_no: z.number().int(), score_a: z.number(), score_b: z.number() }),
  ),
});

/** "matches 第 3 筆的 stage" from a zod issue path. */
function where(path: PropertyKey[]): string {
  const [table, index, field] = path;
  if (typeof index === "number") return `${String(table)} 第 ${index + 1} 筆${field !== undefined ? `的 ${String(field)}` : ""}`;
  if (index !== undefined) return `${String(table)} 的 ${String(index)}`;
  return String(table);
}

export function loadArchive(text: string): LoadResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "這不是 JSON 檔，請選「下載賽事資料」存下來的備份檔（.json）。" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "這不是 VolleyPal 的備份檔。" };
  }

  // Step one, before anything reads the content.
  const redacted = redactBackup(parsed as Record<string, unknown>);

  const t = redacted.tournament;
  if (!t || typeof t !== "object" || Array.isArray(t)) {
    return { ok: false, error: "這不是 VolleyPal 的備份檔：找不到 tournament（賽事）資料。" };
  }
  for (const table of TABLES) {
    if (table in redacted && !Array.isArray(redacted[table])) {
      return { ok: false, error: `備份檔壞掉了：${table} 應該是一份清單。` };
    }
  }

  const up = upgradeBackup(redacted);
  if (!up.ok) return up;

  const withTables = { ...up.backup };
  for (const table of TABLES) withTables[table] ??= [];
  const checked = Schema.safeParse(withTables);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    return { ok: false, error: `備份檔內容不完整：${where(issue.path)}不正確，這個檔案可能被改過。` };
  }
  const d = checked.data;

  const regById = new Map(d.registrations.map((r) => [r.id, r]));
  const captainOf = new Map(d.teams.map((x) => [x.id, x.captain_registration_id]));
  const members: ArchiveMember[] = [];
  for (const m of d.team_members) {
    const r = regById.get(m.registration_id);
    if (!r) continue;
    // Built field by field: the shape is the guarantee, not the redaction alone.
    members.push({
      id: r.id,
      name: r.name,
      preferred_name: r.preferred_name,
      position: (r.position ?? "any") as ArchiveMember["position"],
      skill_level: r.skill_level,
      gender: r.gender as ArchiveMember["gender"],
      team_id: m.team_id,
      is_captain: captainOf.get(m.team_id) === r.id,
    });
  }

  return {
    ok: true,
    archive: {
      formatVersion: up.fromVersion,
      rank:
        up.fromVersion === 1
          ? { rule: "v1" }
          : { rule: "d24", tieOrders: tieOrdersOf(d.tournament as { tie_orders?: unknown }) },
      theme: themeOf((d.tournament as { theme_color?: unknown }).theme_color).key,
      // A bad logo only loses the logo, not the page.
      logo: Array.isArray(redacted.tournament_logos)
        ? logoDataUrl(redacted.tournament_logos[0])
        : null,
      exportedAt: typeof redacted.exported_at === "string" ? redacted.exported_at : null,
      tournament: {
        name: d.tournament.name,
        year: d.tournament.year,
        match_day_date: d.tournament.match_day_date,
        registration_mode: d.tournament.registration_mode,
        num_groups: d.tournament.num_groups ?? 2,
        num_teams: d.tournament.num_teams,
      },
      teams: d.teams as unknown as Team[],
      members,
      matches: d.matches as unknown as Match[],
      sets: d.match_sets as unknown as MatchSet[],
    },
  };
}
