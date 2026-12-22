/**
 * Reading the team registration form (D7) — the one
 * google-apps-script/createCaptainTeamForm.gs builds. Pure, like ./parse.
 *
 * The captain fills one form for the whole team:
 *
 *   隊伍名稱
 *   隊長姓名 / 隊長 Email / 隊長電話 / 隊長性別 / 隊長國籍
 *   隊員 N 姓名 / 隊員 N Email / 隊員 N 性別 / 隊員 N 國籍   (N = 2 … MAX_PLAYERS)
 *
 * The captain is a member and counts toward the roster size. A slot counts as
 * a member when anything in it is filled; every member needs a name and an
 * email — the email is what waivers are matched on (D10) and what tells us a
 * player is already on another team.
 *
 * Titles are matched loosely (spaces, case) but by their 隊長 / 隊員 N prefix,
 * not by pick()'s substring aliases: on this form every member has a 姓名 and
 * an Email question, and substring matching can't tell them apart.
 */

import type { ResponseMap } from "./parse";
import { normalizeEmail, normalizeGender, normalizeNationality } from "./parse";

export interface TeamMemberFields {
  name: string;
  email: string;
  /** The captain's only: members aren't asked. */
  phone: string | null;
  gender: string | null;
  is_taiwanese: boolean;
  is_captain: boolean;
}

export interface TeamRegistrationFields {
  name: string;
  /** Captain first, then slots in form order. */
  members: TeamMemberFields[];
}

export type TeamExtractResult =
  | { ok: true; team: TeamRegistrationFields }
  | { ok: false; reason: "missing_name" | "missing_member_email" | "duplicate_email_in_roster"; detail: string };

type Field = "name" | "email" | "phone" | "gender" | "nationality";

const FIELD_PATTERNS: [Field, RegExp][] = [
  ["name", /^(姓名|name)/i],
  ["email", /^(e-?mail|電子郵件)/i],
  ["phone", /^(電話|phone)/i],
  ["gender", /^(性別|gender)/i],
  ["nationality", /^(國籍|nationality|是否為台灣人)/i],
];

function fieldOf(rest: string): Field | null {
  const s = rest.replace(/^[\s:：]+/, "");
  for (const [f, re] of FIELD_PATTERNS) if (re.test(s)) return f;
  return null;
}

type Slot = Partial<Record<Field, string>>;

/** Slot 1 = captain, 2… = 隊員 N. */
function readSlots(responses: ResponseMap): { teamName: string | null; slots: Map<number, Slot> } {
  let teamName: string | null = null;
  const slots = new Map<number, Slot>();
  for (const [title, values] of Object.entries(responses)) {
    const value = values?.[0]?.trim() ?? "";
    const t = title.trim();
    if (/^(隊伍名稱|隊名|team name)/i.test(t)) {
      if (value) teamName = value;
      continue;
    }
    let slotNo: number | null = null;
    let rest = "";
    const captain = t.match(/^隊長\s*(.*)$/);
    const member = t.match(/^隊員\s*(\d+)\s*(.*)$/);
    if (captain) {
      slotNo = 1;
      rest = captain[1];
    } else if (member) {
      slotNo = Number(member[1]);
      rest = member[2];
    }
    if (slotNo === null) continue;
    const field = fieldOf(rest);
    if (!field || !value) continue;
    const slot = slots.get(slotNo) ?? {};
    slot[field] = value;
    slots.set(slotNo, slot);
  }
  return { teamName, slots };
}

const slotLabel = (n: number) => (n === 1 ? "隊長" : `隊員 ${n}`);

export function extractTeamRegistration(responses: ResponseMap): TeamExtractResult {
  const { teamName, slots } = readSlots(responses);
  if (!teamName) {
    return { ok: false, reason: "missing_name", detail: "沒有填隊伍名稱。" };
  }
  const captain = slots.get(1);
  if (!captain?.name) {
    return { ok: false, reason: "missing_name", detail: "沒有填隊長姓名。" };
  }

  const members: TeamMemberFields[] = [];
  const seen = new Map<string, string>();
  for (const n of [...slots.keys()].sort((a, b) => a - b)) {
    const s = slots.get(n)!;
    if (!s.name) {
      // Something filled in a slot with no name: likely a person whose name
      // was skipped. Not a blank slot to drop quietly.
      return { ok: false, reason: "missing_name", detail: `${slotLabel(n)} 有填資料但沒有填姓名。` };
    }
    const email = normalizeEmail(s.email ?? null);
    if (!email) {
      return {
        ok: false,
        reason: "missing_member_email",
        detail: `${slotLabel(n)}（${s.name}）沒有填 email。每位隊員都需要 email 才能配對 waiver。`,
      };
    }
    const dupOf = seen.get(email);
    if (dupOf) {
      return {
        ok: false,
        reason: "duplicate_email_in_roster",
        detail: `${dupOf} 和 ${s.name} 填了同一個 email（${email}）。`,
      };
    }
    seen.set(email, s.name);
    members.push({
      name: s.name,
      email,
      phone: n === 1 ? (s.phone ?? null) : null,
      gender: normalizeGender(s.gender ?? null),
      is_taiwanese: normalizeNationality(s.nationality ?? null),
      is_captain: n === 1,
    });
  }
  return { ok: true, team: { name: teamName, members } };
}

/** Why a roster of `count` is outside [min, max] (D7), or null. */
export function teamSizeIssue(count: number, min: number, max: number): string | null {
  if (count < min) return `名單 ${count} 人，少於下限 ${min} 人`;
  if (count > max) return `名單 ${count} 人，超過上限 ${max} 人`;
  return null;
}

/**
 * What replacing a team's roster will do (D7), as apply_team_submission
 * works it out in dry-run mode: members matched by email.
 */
export interface ReplacementPlan {
  /** On both rosters: registration (and its waiver match) kept, details updated. */
  kept: { name: string; email: string; oldName: string }[];
  /** Only on the new roster: registration added. */
  added: { name: string; email: string }[];
  /** Only on the old roster: registration DELETED (irreversible). */
  removed: { name: string; email: string }[];
}

/** The emails of a plan, list by list — what the confirm dialog sends back. */
export interface ExpectedReplacement {
  kept: string[];
  added: string[];
  removed: string[];
}

/**
 * Whether the plan worked out now matches the one the admin confirmed with
 * their PIN. The dialog shows a plan, the admin reads it and types the PIN;
 * if the roster changed meanwhile (another admin, another submission), the
 * replace must not go ahead on a list nobody saw.
 */
export function sameReplacementPlan(plan: ReplacementPlan, expected: ExpectedReplacement): boolean {
  const same = (a: string[], b: string[]) =>
    a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
  return (
    same(plan.kept.map((m) => m.email), expected.kept) &&
    same(plan.added.map((m) => m.email), expected.added) &&
    same(plan.removed.map((m) => m.email), expected.removed)
  );
}
