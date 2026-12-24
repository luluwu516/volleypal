/**
 * Turning a Google Form response map into VolleyPal rows. Pure: no database,
 * no request. The webhook stores the raw map first (form_submissions, D21)
 * and then runs it through here, so everything that can go wrong with a
 * form's shape is decided by these functions and is unit-testable.
 */

import { normalizeMbti } from "@/lib/mbti";
import { normalizeBloodType } from "@/lib/bloodType";

/** Apps Script `namedValues` is `{ [question title]: string[] }`. */
export type ResponseMap = Record<string, string[]>;

/**
 * Apps Script can include non-string-array values (checkbox empties, a
 * scalar from the getItemResponses fallback). Coerce everything to string[]
 * so the rest of this module can assume one shape.
 */
export function normalizeResponses(raw: Record<string, unknown>): ResponseMap {
  const out: ResponseMap = {};
  for (const [k, v] of Object.entries(raw)) {
    if (Array.isArray(v)) out[k] = v.map((x) => String(x ?? ""));
    else if (v == null) out[k] = [];
    else out[k] = [String(v)];
  }
  return out;
}

/**
 * Alias-based lookup: the first question whose title CONTAINS one of the
 * aliases (case-insensitive) and has a non-blank answer. Cheap and forgiving
 * of title variants across years and organisers — but aliases must be
 * specific enough that no OTHER question's title contains them, or that
 * question's answer leaks in (see PREFERRED_NAME_ALIASES).
 */
export function pick(responses: ResponseMap, keys: string[]): string | null {
  for (const k of keys) {
    for (const formKey of Object.keys(responses)) {
      if (formKey.toLowerCase().includes(k.toLowerCase())) {
        const val = responses[formKey]?.[0]?.trim();
        if (val) return val;
      }
    }
  }
  return null;
}

export const NAME_ALIASES = ["name", "姓名"];
export const EMAIL_ALIASES = ["email", "e-mail", "電子郵件", "電子信箱"];
export const NATIONALITY_ALIASES = ["國籍", "nationality", "country"];
// D23. Not a bare "type": pick() matches on substring.
export const BLOOD_TYPE_ALIASES = ["血型", "blood"];

/**
 * Question titles that map to `preferred_name`. DELIBERATELY specific: the
 * bare word "preferred" is out because pick() matches on substring, so a form
 * titled 「場上偏好位置 (Preferred Position)」 would hijack the nickname field
 * with a position answer whenever the nickname question was left blank. That
 * shipped once — nicknames came back as "千萬不要讓我舉球".
 */
export const PREFERRED_NAME_ALIASES = [
  "preferred_name",
  "preferred name",
  "nickname",
  "暱稱",
  "常用稱呼",
  "英文名",
];

/**
 * The legal name. "name" is a substring of 「暱稱 / Preferred Name」 and
 * "Nickname", so on a form that asks the nickname first, a plain
 * pick(NAME_ALIASES) returned the nickname. Nickname titles are skipped
 * first; only when nothing else answers is every title tried — a legal-name
 * title can itself contain an alias, e.g. 「姓名（中文或英文名）」.
 */
export function pickName(responses: ResponseMap): string | null {
  const isNickname = (title: string) =>
    PREFERRED_NAME_ALIASES.some((a) => title.toLowerCase().includes(a.toLowerCase()));
  const others = Object.fromEntries(Object.entries(responses).filter(([k]) => !isNickname(k)));
  return pick(others, NAME_ALIASES) ?? pick(responses, NAME_ALIASES);
}

/**
 * Lower-cased and trimmed. Emails are matched by equality on this form
 * everywhere — waiver ↔ registration, duplicate detection — so they're
 * stored this way too. (v1 matched with ILIKE, where `_` in an address is a
 * wildcard: "a_b@x.com" matched "axb@x.com".)
 */
export function normalizeEmail(raw: string | null): string | null {
  const e = raw?.trim().toLowerCase();
  return e ? e : null;
}

// Negation markers that flip "舉球" from a setter signal to an any signal.
// Checked BEFORE the positive setter phrase so「千萬不要讓我舉球」or "please
// don't setter" resolves to `any` instead of `setter`.
const SETTER_NEGATION = [
  "不要", "非舉", "不想", "拒絕",
  "don't", "do not", "no setter", "non-setter", "non setter",
];

export function normalizePosition(raw: string | null): string {
  if (!raw) return "any";
  const lower = raw.toLowerCase();
  const isSetterMention =
    lower.includes("舉球") || lower.includes("二傳") || lower.includes("setter");
  if (isSetterMention && SETTER_NEGATION.some((n) => lower.includes(n))) {
    return "any";
  }
  if (isSetterMention) return "setter";
  if (lower.includes("主攻") || lower.includes("outside")) return "outside";
  if (lower.includes("副攻") || lower.includes("攔網") || lower.includes("middle")) return "middle";
  if (lower.includes("自由") || lower.includes("libero")) return "libero";
  if (lower.includes("接應") || lower.includes("opposite")) return "opposite";
  return "any";
}

/**
 * Chinese markers are unambiguous (女 ⊄ 男) and checked first. English needs
 * "female" BEFORE "male" because "female".includes("male") — an earlier loop
 * in the other order filed the whole women's roster as male.
 */
export function normalizeGender(raw: string | null): string | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (lower.includes("女")) return "female";
  if (lower.includes("男")) return "male";
  if (lower.includes("female")) return "female";
  if (lower.includes("male")) return "male";
  return "other";
}

/**
 * Whether the registrant is Taiwanese. Defaults to true: a blank or
 * unrecognised answer should not consume a reserved non-Taiwanese slot.
 * Negations (非台灣, non-Taiwan) are checked before the positive match,
 * since they usually contain the word 台灣 too.
 */
export function normalizeNationality(raw: string | null): boolean {
  if (!raw) return true;
  const lower = raw.toLowerCase().trim();
  const nonTwMarkers = [
    "非台", "非臺", "外籍", "外國", "海外", "國外", "其他",
    "non-taiwan", "non taiwan", "non-tw", "not taiwan", "not-taiwan",
    "foreign", "overseas", "abroad", "international", "other",
  ];
  if (nonTwMarkers.some((m) => lower.includes(m))) return false;
  return true;
}

/**
 * Google Forms date answers come in the form's locale: 2026-06-15,
 * 6/15/2026, 2026/06/15, 15/6/2026, Jun 15, 2026. Null if unparseable.
 *
 * Never through `new Date(raw)` for these: it reads "1990/06/15" or
 * "6/15/1990" as local midnight, so anywhere east of UTC (a laptop in
 * Taiwan) the date came back a day early. Numbers are picked out and built
 * with Date.UTC; month names get an explicit " UTC" before parsing.
 *
 * The rules:
 *   y/m/d          a date that exists, year ≥ 100
 *   a/b/y          month/day/year when a ≤ 12 and b ≤ 31 (2-digit year:
 *                  < 50 → 20xx); otherwise day/month/year (2-digit year:
 *                  < 30 → 20xx)
 * A date that doesn't exist (1990/02/30, 4/31) is null in every format,
 * month names included; it used to roll into the next month.
 * Separators: / - .
 */
export function parseBirthday(raw: string | null): string | null {
  const s = raw?.trim();
  if (!s) return null;
  // A date that doesn't exist (2/30, 4/31, 2/29 off a leap year) is null,
  // not rolled into the next month: it's a typo, and a null birthday shows
  // up as 未填生日 on the teams where a made-up 3/2 would pass unnoticed.
  // Years below 100 are refused too — Date.UTC would read 0090 as 1990.
  const utc = (y: number, m: number, d: number) => {
    if (y < 100) return null;
    const date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
      return null;
    }
    return date.toISOString().slice(0, 10);
  };

  const ymd = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/);
  if (ymd) return utc(+ymd[1], +ymd[2], +ymd[3]);

  const abY = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (abY) {
    const [a, b, yRaw] = [+abY[1], +abY[2], abY[3]];
    const y = +yRaw;
    if (a >= 1 && a <= 12 && b >= 1 && b <= 31) {
      return utc(yRaw.length === 2 ? y + (y < 50 ? 2000 : 1900) : y, a, b);
    }
    return utc(yRaw.length === 2 ? y + (y < 30 ? 2000 : 1900) : y, b, a);
  }

  // Month names (Jun 15, 1990 / 15 Jun 1990): pinned to UTC. The parser rolls
  // Feb 30 into March too, so the day it read must be the day written.
  const named = new Date(`${s} UTC`);
  if (!Number.isNaN(named.getTime())) {
    const day = s.match(/(?<!\d)(\d{1,2})(?!\d)/);
    if (day && +day[1] !== named.getUTCDate()) return null;
    return named.getUTCFullYear() < 100 ? null : named.toISOString().slice(0, 10);
  }
  // Anything carrying its own time zone (1990-06-15T00:00:00Z).
  const native = new Date(s);
  return Number.isNaN(native.getTime()) ? null : native.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Whole-submission extraction
// ---------------------------------------------------------------------------

/** Fields a registration form can carry, already normalised. */
export interface RegistrationFields {
  name: string;
  preferred_name: string | null;
  gender: string | null;
  birthday: string | null;
  position: string;
  mbti: string | null;
  email: string | null;
  phone: string | null;
  is_taiwanese: boolean;
  /** Whether the form asked about nationality at all. An edit-resubmission
   *  only overwrites is_taiwanese when it did, since the field has a
   *  default rather than a null. */
  asked_nationality: boolean;
  /** D23, optional; null for 「不知道」 or no answer. */
  blood_type: string | null;
}

export type Extracted<T> =
  | { ok: true; fields: T }
  | { ok: false; reason: string; detail: string };

export function extractRegistration(r: ResponseMap): Extracted<RegistrationFields> {
  const name = pickName(r);
  if (!name) {
    return {
      ok: false,
      reason: "missing_name",
      detail: `找不到姓名欄位。表單欄位：${Object.keys(r).join("、") || "（無）"}`,
    };
  }
  const nationalityRaw = pick(r, NATIONALITY_ALIASES);
  return {
    ok: true,
    fields: {
      name,
      preferred_name: pick(r, PREFERRED_NAME_ALIASES),
      gender: normalizeGender(pick(r, ["gender", "性別", "sex"])),
      birthday: parseBirthday(pick(r, ["birthday", "生日", "dob"])),
      position: normalizePosition(pick(r, ["position", "位置"])),
      mbti: normalizeMbti(pick(r, ["mbti", "人格", "性格"])),
      email: normalizeEmail(pick(r, EMAIL_ALIASES)),
      phone: pick(r, ["phone", "電話"]),
      is_taiwanese: normalizeNationality(nationalityRaw),
      asked_nationality: nationalityRaw != null,
      blood_type: normalizeBloodType(pick(r, BLOOD_TYPE_ALIASES)),
    },
  };
}

/**
 * The patch an edit-resubmission applies to an existing registration: only
 * fields that came back with a value. Google Form edits often omit
 * untouched optional answers, and pick() can't tell "absent" from "blank",
 * so writing nulls would erase good data. Never touches is_active /
 * confirmation — a resubmission must not undo an admin's decision.
 */
export function registrationUpdatePatch(
  f: RegistrationFields,
): Record<string, unknown> {
  const patch: Record<string, unknown> = { name: f.name };
  if (f.preferred_name != null) patch.preferred_name = f.preferred_name;
  if (f.gender != null) patch.gender = f.gender;
  if (f.birthday != null) patch.birthday = f.birthday;
  if (f.position !== "any") patch.position = f.position;
  if (f.mbti != null) patch.mbti = f.mbti;
  if (f.blood_type != null) patch.blood_type = f.blood_type;
  if (f.phone != null) patch.phone = f.phone;
  if (f.asked_nationality) patch.is_taiwanese = f.is_taiwanese;
  return patch;
}

export interface WaiverFields {
  name: string | null;
  email: string | null;
}

/**
 * A waiver always extracts: even with no email and no name it's a signature
 * someone made, and it lands unmatched for an admin to place by hand. (v1
 * rejected email-less waivers, leaving them only in the Google Sheet.)
 */
export function extractWaiver(r: ResponseMap): WaiverFields {
  return {
    name: pickName(r),
    email: normalizeEmail(pick(r, EMAIL_ALIASES)),
  };
}

/**
 * Whether two submitted names are the same person's, as far as a
 * registration's email key goes: trimmed, inner whitespace collapsed, case
 * ignored. A different name on an email already registered is most likely a
 * second person sharing the address (a couple, a parent and child), not an
 * edit — see email_shared in ./review.
 */
export function sameName(a: string, b: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return norm(a) === norm(b);
}
