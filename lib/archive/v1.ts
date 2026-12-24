/**
 * Format v1 → v2 (D5, D20, D10, D19): the 2026 backups, exported before
 * format_version existed, into the shape `buildBackupPayload()` exports now.
 *
 * Pure and tolerant: it also runs on a redacted file (the viewer strips PII
 * and unused tables first), so any table may be missing and counts as empty.
 *
 * What changes:
 *  - matches: `phase` → stage / tier / round / slot; the team_a_source /
 *    team_b_source display strings → team_a_from / team_b_from (D20). v1
 *    stored two generations of wording ("Gold Semi 1 W", later
 *    "準決賽 1 勝者"); both are read. A string neither reads falls back to
 *    what that position takes in the derived format. v1 had no planned
 *    referees, so referee_from is null.
 *  - tournament: skip_third_place / skip_silver_bracket /
 *    skip_silver_third_place → tier_options (D19), `mode` dropped (v2 has
 *    only grouping_strategy), plus the v2 columns with
 *    v1's meaning (individual mode, 2 groups, the foreign cap applied to the
 *    whole tournament), and the later tie_orders / theme_color at their
 *    defaults; no logo.
 *  - waivers (D10): registrations.waiver_signed_at and pending_waivers → one
 *    waivers table. v1 didn't record how a waiver was matched; matched ones
 *    are marked auto_email (2026-12 decision: most were).
 *  - registrations lose waiver_signed_at and raw_form_payload (D21's
 *    form_submissions didn't exist; v1 has none to rebuild).
 */

import {
  deriveFormat,
  type Format,
  type KnockoutRound,
  type Source,
  type Tier,
  type TierOption,
} from "../tournamentFormat";

type Row = Record<string, unknown>;

const rows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);

/** A copy without the columns v2 no longer has. */
function omit(r: Row, keys: string[]): Row {
  return Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k)));
}

const PHASES: Record<string, { tier: Tier; round: KnockoutRound } | null> = {
  group: null,
  semifinal: { tier: "gold", round: "semifinal" },
  final: { tier: "gold", round: "final" },
  third_place: { tier: "gold", round: "third_place" },
  silver_semifinal: { tier: "silver", round: "semifinal" },
  silver_final: { tier: "silver", round: "final" },
  silver_third_place: { tier: "silver", round: "third_place" },
};

/**
 * A v1 team_*_source string as a D20 source, or null when it isn't one v1
 * wrote. v1 had two groups and two tiers, so nothing else is valid.
 */
export function parseV1Source(raw: unknown): Source | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  let m = /^(?:([AB]) 組|Group ([AB])) #(\d+)$/.exec(s);
  if (m) return { type: "group_rank", group: m[1] ?? m[2], rank: Number(m[3]) };
  m = /^(Gold|Silver) Semi ([12]) ([WL])$/.exec(s);
  if (m) {
    return {
      type: m[3] === "W" ? "winner" : "loser",
      tier: m[1] === "Gold" ? "gold" : "silver",
      round: "semifinal",
      slot: Number(m[2]),
    };
  }
  m = /^(5-8 )?準決賽 ([12]) (勝者|敗者)$/.exec(s);
  if (m) {
    return {
      type: m[3] === "勝者" ? "winner" : "loser",
      tier: m[1] ? "silver" : "gold",
      round: "semifinal",
      slot: Number(m[2]),
    };
  }
  return null;
}

function tierOptions(t: Row): TierOption[] {
  const out: TierOption[] = [];
  if (t.skip_third_place === true) out.push({ tier: "gold", third_place: false });
  if (t.skip_silver_bracket === true) out.push({ tier: "silver", play: false });
  else if (t.skip_silver_third_place === true) out.push({ tier: "silver", third_place: false });
  return out;
}

/** Every position played, for looking up what a position takes when its
 *  stored source can't be read. Null when the team count makes no format. */
function lookupFormat(matches: Row[], fallbackTeams: number, groupRounds: number): Format | null {
  const teams = new Set<unknown>();
  for (const m of matches) {
    if (m.phase !== "group") continue;
    if (m.team_a_id) teams.add(m.team_a_id);
    if (m.team_b_id) teams.add(m.team_b_id);
  }
  for (const n of [teams.size, fallbackTeams]) {
    try {
      return deriveFormat({ numTeams: n, numGroups: 2, groupRounds });
    } catch {
      // try the next guess
    }
  }
  return null;
}

const byTime = (a: Row, b: Row) =>
  String(a.scheduled_at ?? "").localeCompare(String(b.scheduled_at ?? "")) ||
  Number(a.court ?? 0) - Number(b.court ?? 0) ||
  String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) ||
  String(a.id ?? "").localeCompare(String(b.id ?? ""));

function convertMatches(matches: Row[], format: Format | null): Row[] {
  const slotOf = new Map<Row, number>();

  // Group matches: schedule order within each group.
  const groups = new Map<string, Row[]>();
  for (const m of matches) {
    if (m.phase !== "group") continue;
    const g = String(m.group_label);
    groups.set(g, [...(groups.get(g) ?? []), m]);
  }
  for (const list of groups.values()) [...list].sort(byTime).forEach((m, i) => slotOf.set(m, i + 1));

  // Knockout: a semifinal's slot is its team A's group (v1 crossover: semi 1
  // is A #top vs B #bottom). Unreadable ones take the free slots in row order.
  const positions = new Map<string, Row[]>();
  for (const m of matches) {
    if (m.phase === "group" || !PHASES[String(m.phase)]) continue;
    const k = String(m.phase);
    positions.set(k, [...(positions.get(k) ?? []), m]);
  }
  for (const list of positions.values()) {
    const taken = new Set<number>();
    const rest: Row[] = [];
    for (const m of list) {
      const a = parseV1Source(m.team_a_source);
      const want =
        PHASES[String(m.phase)]?.round === "semifinal" && a?.type === "group_rank"
          ? ["A", "B"].indexOf(a.group) + 1
          : null;
      if (want && !taken.has(want)) {
        taken.add(want);
        slotOf.set(m, want);
      } else rest.push(m);
    }
    let next = 1;
    for (const m of rest) {
      while (taken.has(next)) next++;
      taken.add(next);
      slotOf.set(m, next);
    }
  }

  return matches.map((m) => {
    const rest = omit(m, ["phase", "team_a_source", "team_b_source"]);
    const pos = PHASES[String(m.phase)];
    const slot = slotOf.get(m) ?? 1;
    const spec = pos
      ? format?.tiers
          .find((t) => t.tier === pos.tier)
          ?.matches.find((x) => x.round === pos.round && x.slot === slot)
      : undefined;
    return {
      ...rest,
      stage: pos ? "knockout" : "group",
      group_label: pos ? null : (m.group_label ?? null),
      tier: pos?.tier ?? null,
      round: pos?.round ?? null,
      slot,
      team_a_from: pos ? (parseV1Source(m.team_a_source) ?? spec?.teamA ?? null) : null,
      team_b_from: pos ? (parseV1Source(m.team_b_source) ?? spec?.teamB ?? null) : null,
      referee_from: null,
    };
  });
}

function convertWaivers(registrations: Row[], pending: Row[]): Row[] {
  const matched = registrations
    .filter((r) => r.waiver_signed_at)
    .map((r) => ({
      // v1 kept no waiver row of its own; the registration's id is unique
      // and stable, so the same file always converts to the same ids.
      id: r.id,
      tournament_id: r.tournament_id ?? null,
      submission_id: null,
      email: r.email ?? null,
      name: r.name ?? null,
      signed_at: r.waiver_signed_at,
      registration_id: r.id,
      match_method: "auto_email",
      matched_by: null,
      matched_at: r.waiver_signed_at,
      archived_at: null,
      archived_by: null,
      created_at: r.waiver_signed_at,
    }));
  const unmatched = pending.map((w) => ({
    id: w.id,
    tournament_id: w.tournament_id ?? null,
    submission_id: null,
    email: w.email ?? null,
    name: w.name ?? null,
    signed_at: w.submitted_at ?? null,
    registration_id: null,
    match_method: null,
    matched_by: null,
    matched_at: null,
    archived_at: null,
    archived_by: null,
    created_at: w.submitted_at ?? null,
  }));
  return [...matched, ...unmatched];
}

export function v1ToV2(v1: Row): Row {
  const t = (v1.tournament ?? {}) as Row;
  const teams = rows(v1.teams);
  const matches = rows(v1.matches);
  const registrations = rows(v1.registrations);

  const groupRounds = typeof t.group_rounds === "number" ? t.group_rounds : 1;
  const numTeams = typeof t.num_teams === "number" ? t.num_teams : teams.length || 8;
  const tournament: Row = {
    // `mode` (classic / zodiac) was superseded by grouping_strategy; v2 has no column.
    ...omit(t, ["skip_third_place", "skip_silver_bracket", "skip_silver_third_place", "mode"]),
    num_teams: numTeams,
    group_rounds: groupRounds,
    registration_mode: "individual",
    num_groups: 2,
    tier_options: tierOptions(t),
    min_team_size: 6,
    max_team_size: 12,
    non_taiwanese_scope: "tournament",
    registration_sheet_id: null,
    waiver_sheet_id: null,
    day_starts_at: null,
    // Later columns, at what they mean for 2026: no organizer-decided ties
    // (v1 ranked by total points, D24 didn't exist), the default color.
    tie_orders: [],
    theme_color: "orange",
  };

  return {
    ...omit(v1, ["pending_waivers"]),
    format_version: 2,
    tournament,
    form_submissions: [],
    registrations: registrations.map((r) => ({
      ...omit(r, ["waiver_signed_at", "raw_form_payload"]),
      submission_id: null,
      blood_type: r.blood_type ?? null,
    })),
    teams: teams.map((x) => ({ submission_id: null, confirmed_by: null, confirmed_at: null, ...x })),
    // v1's role column was never used (always null) and v2 dropped it.
    team_members: rows(v1.team_members).map((m) => ({ team_id: m.team_id, registration_id: m.registration_id })),
    waivers: convertWaivers(registrations, rows(v1.pending_waivers)),
    matches: convertMatches(matches, lookupFormat(matches, numTeams, groupRounds)),
    match_sets: rows(v1.match_sets),
    announcements: rows(v1.announcements),
    tournament_logos: [],
  };
}
