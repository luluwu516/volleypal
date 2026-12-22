/**
 * Ways to classify a player for team building (D23). A strategy is a
 * classifier × a mode:
 *
 *   *_together  same category, same team (proportional team counts, D15)
 *   *_mixed     every team gets a spread of the categories
 *   balanced    no classifier: skill, gender and position only (D14)
 *
 * A classifier is only a pure function player → category | null, plus its
 * labels. null means the player lacks the data it needs (no birthday, no
 * MBTI, no blood type, a birthday outside the lunar table); the team builder
 * treats them as fill-ins, placed last and noted on their team (D23). Adding
 * a new way to classify players is adding one entry here and its two enum
 * values — lib/teamBalancer needs no change.
 */

import type { BloodType, GroupingStrategy, MbtiTypeCode, Registration } from "./db/types";
import { elementFromBirthday, ELEMENT_LABELS_ZH, type Element } from "./zodiac";
import { MBTI_TO_TEMPERAMENT, TEMPERAMENT_LABELS_ZH, TEMPERAMENTS, type Temperament } from "./mbti";
import { chineseZodiacTrine, TRINE_LABELS_ZH, TRINES, type Trine } from "./chineseZodiac";
import { BLOOD_TYPES } from "./bloodType";

/** What a classifier may look at. */
export interface ClassifiablePlayer {
  birthday: Date | null;
  mbti?: MbtiTypeCode;
  bloodType?: BloodType;
}

export type ClassifierKey = "zodiac" | "mbti" | "chinese_zodiac" | "blood_type";
/** Registration field a classifier reads — for the settings page's hint. */
export type ClassifierField = "birthday" | "mbti" | "blood_type";

export interface Classifier {
  key: ClassifierKey;
  /** "星座象" — used in strategy labels: 同星座象 / 打散星座象. */
  name: string;
  categories: readonly string[];
  /** "水局", "A 型". */
  label: (category: string) => string;
  classify: (p: ClassifiablePlayer) => string | null;
  field: ClassifierField;
  /** "生日" — the settings page's 「需要：生日」. */
  fieldLabel: string;
  /**
   * Why a player classified as null has no category, for team notes:
   * 「含 1 位未填生日」. Per player because the reasons differ — a birthday
   * the lunar table can't place is 無法判斷生肖, not 未填生日.
   */
  missingLabel: (p: ClassifiablePlayer) => string;
}

/**
 * A registration row as a classifier input. Birthdays are stored as dates
 * ("1990-01-27"); noon keeps the calendar day in any time zone.
 */
export function classifiableFromRegistration(
  r: Pick<Registration, "birthday" | "mbti" | "blood_type">,
): ClassifiablePlayer {
  return {
    birthday: r.birthday ? new Date(r.birthday + "T12:00:00") : null,
    mbti: r.mbti ?? undefined,
    bloodType: r.blood_type ?? undefined,
  };
}

/**
 * Category of each player plus the team's majority category — the board and
 * the public roster tag players with it. Index is the category's position in
 * classifier.categories (for a stable colour), -1 for a fill-in.
 */
export function categoryIndex(classifier: Classifier, p: ClassifiablePlayer): number {
  const c = classifier.classify(p);
  return c === null ? -1 : classifier.categories.indexOf(c);
}

/** How many of these registrations each classifier would treat as a fill-in. */
export function missingDataCounts(
  regs: Pick<Registration, "birthday" | "mbti" | "blood_type">[],
): Record<ClassifierKey, number> {
  const out = { zodiac: 0, mbti: 0, chinese_zodiac: 0, blood_type: 0 } as Record<ClassifierKey, number>;
  for (const r of regs) {
    const p = classifiableFromRegistration(r);
    for (const c of Object.values(CLASSIFIERS)) if (c.classify(p) === null) out[c.key]++;
  }
  return out;
}

const validDate = (d: Date | null) => (d && !Number.isNaN(d.getTime()) ? d : null);

export const CLASSIFIERS: Record<ClassifierKey, Classifier> = {
  zodiac: {
    key: "zodiac",
    name: "星座象",
    categories: ["fire", "earth", "air", "water"] satisfies Element[],
    label: (c) => ELEMENT_LABELS_ZH[c as Element] ?? c,
    classify: (p) => {
      const d = validDate(p.birthday);
      return d ? elementFromBirthday(d) : null;
    },
    field: "birthday",
    fieldLabel: "生日",
    missingLabel: () => "未填生日",
  },
  mbti: {
    key: "mbti",
    name: "MBTI 氣質",
    categories: TEMPERAMENTS,
    label: (c) => TEMPERAMENT_LABELS_ZH[c as Temperament] ?? c,
    classify: (p) => (p.mbti ? MBTI_TO_TEMPERAMENT[p.mbti] ?? null : null),
    field: "mbti",
    fieldLabel: "MBTI",
    missingLabel: () => "未填 MBTI",
  },
  chinese_zodiac: {
    key: "chinese_zodiac",
    name: "生肖三合",
    categories: TRINES,
    label: (c) => TRINE_LABELS_ZH[c as Trine] ?? c,
    classify: (p) => chineseZodiacTrine(validDate(p.birthday)),
    field: "birthday",
    fieldLabel: "生日",
    // A birthday before 1930 / after 2050 is outside the lunar table: given,
    // but no 生肖 can be told from it (2026-12 decision: say so, rather than
    // 未填生日, which would send the organizer looking for a blank field).
    missingLabel: (p) => (validDate(p.birthday) ? "無法判斷生肖" : "未填生日"),
  },
  blood_type: {
    key: "blood_type",
    name: "血型",
    categories: BLOOD_TYPES,
    label: (c) => `${c} 型`,
    classify: (p) => p.bloodType ?? null,
    field: "blood_type",
    fieldLabel: "血型",
    missingLabel: () => "未填血型",
  },
};

export const GROUPING_STRATEGIES: readonly GroupingStrategy[] = [
  "balanced",
  "zodiac_together",
  "zodiac_mixed",
  "mbti_together",
  "mbti_mixed",
  "chinese_zodiac_together",
  "chinese_zodiac_mixed",
  "blood_type_together",
  "blood_type_mixed",
];

export type StrategyMode = "balanced" | "together" | "mixed";

export function strategyParts(s: GroupingStrategy): { classifier: Classifier | null; mode: StrategyMode } {
  if (s === "balanced") return { classifier: null, mode: "balanced" };
  const mode: StrategyMode = s.endsWith("_together") ? "together" : "mixed";
  const key = s.replace(/_(together|mixed)$/, "") as ClassifierKey;
  return { classifier: CLASSIFIERS[key], mode };
}

/** "均衡分隊", "同星座象", "打散生肖三合". */
export function strategyLabel(s: GroupingStrategy): string {
  const { classifier, mode } = strategyParts(s);
  if (!classifier) return "均衡分隊";
  return `${mode === "together" ? "同" : "打散"}${classifier.name}`;
}

/** One line on what the strategy does, for the settings select and the 一鍵分隊 dialog. */
export function strategyDescription(s: GroupingStrategy): string {
  const { classifier, mode } = strategyParts(s);
  if (!classifier) return "只看技術分數、性別、位置，平均分配";
  const cats = classifier.categories.map(classifier.label).join("/");
  return mode === "together"
    ? `${cats} 各自成隊，隊數依人數比例分配`
    : `每隊盡量混合 ${cats}`;
}
