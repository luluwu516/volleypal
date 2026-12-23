/**
 * 十二生肖三合 (D23): the Chinese zodiac animal of a birthday, grouped into
 * the four trines of animals four years apart —
 *   申子辰 水局 · 亥卯未 木局 · 寅午戌 火局 · 巳酉丑 金局.
 *
 * The zodiac year turns at lunar new year, not on 1 January, so someone born
 * on 2024-02-09 is a 兔 (2023) and someone born the next day a 龍 (2024).
 * The new-year dates are a built-in table rather than an astronomical
 * calculation: there are only a few dozen birth years that matter, a table
 * can be checked by eye, and it has no dependency on the runtime's ICU data.
 * A birthday outside the table is treated as missing data, like no birthday.
 *
 * The table was generated with ICU's Chinese calendar (Intl.DateTimeFormat
 * "en-u-ca-chinese", the 正月初一 of each year) and spot-checked against
 * published dates; tests/classifiers.test.ts pins several of them.
 */

export const LUNAR_TABLE_FIRST_YEAR = 1930;
export const LUNAR_TABLE_LAST_YEAR = 2050;

/** Lunar new year of LUNAR_TABLE_FIRST_YEAR + i, as "MMDD". */
const NEW_YEAR_MMDD: readonly string[] = [
  // 1930–1939
  "0130", "0217", "0206", "0126", "0214", "0204", "0124", "0211", "0131", "0219",
  // 1940–1949
  "0208", "0127", "0215", "0205", "0125", "0213", "0202", "0122", "0210", "0129",
  // 1950–1959
  "0217", "0206", "0127", "0214", "0204", "0124", "0212", "0131", "0218", "0208",
  // 1960–1969
  "0128", "0215", "0205", "0125", "0213", "0202", "0121", "0209", "0130", "0217",
  // 1970–1979
  "0206", "0127", "0215", "0203", "0123", "0211", "0131", "0218", "0207", "0128",
  // 1980–1989
  "0216", "0205", "0125", "0213", "0202", "0220", "0209", "0129", "0217", "0206",
  // 1990–1999
  "0127", "0215", "0204", "0123", "0210", "0131", "0219", "0207", "0128", "0216",
  // 2000–2009
  "0205", "0124", "0212", "0201", "0122", "0209", "0129", "0218", "0207", "0126",
  // 2010–2019
  "0214", "0203", "0123", "0210", "0131", "0219", "0208", "0128", "0216", "0205",
  // 2020–2029
  "0125", "0212", "0201", "0122", "0210", "0129", "0217", "0207", "0126", "0213",
  // 2030–2039
  "0202", "0123", "0211", "0131", "0219", "0208", "0128", "0215", "0204", "0124",
  // 2040–2049
  "0212", "0201", "0122", "0210", "0130", "0217", "0206", "0126", "0214", "0202",
  // 2050–2050
  "0123",
];

export type Trine = "water" | "wood" | "fire" | "metal";
export const TRINES: readonly Trine[] = ["water", "wood", "fire", "metal"];
export const TRINE_LABELS_ZH: Record<Trine, string> = {
  water: "水局",
  wood: "木局",
  fire: "火局",
  metal: "金局",
};

/** Local calendar date as a comparable "YYYYMMDD" number. */
function ymd(d: Date): number {
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

/** The lunar year a birthday falls in, or null outside the table. */
export function lunarYearOf(birthday: Date | null | undefined): number | null {
  if (!birthday || Number.isNaN(birthday.getTime())) return null;
  const y = birthday.getFullYear();
  const newYear = (year: number) => {
    const mmdd = NEW_YEAR_MMDD[year - LUNAR_TABLE_FIRST_YEAR];
    return mmdd === undefined ? null : year * 10000 + Number(mmdd);
  };
  const thisNewYear = newYear(y);
  if (thisNewYear !== null && ymd(birthday) >= thisNewYear) return y;
  // Before this year's new year (or past the table's end): the previous
  // lunar year, if the table covers it.
  if (thisNewYear === null) return null;
  return newYear(y - 1) === null ? null : y - 1;
}

/**
 * The trine of a birthday's zodiac animal. Animal index = (year - 4) mod 12
 * with 0 = 鼠 (子); 子 辰 申 are 0 4 8 — the trines are the index mod 4.
 */
export function chineseZodiacTrine(birthday: Date | null | undefined): Trine | null {
  const year = lunarYearOf(birthday);
  if (year === null) return null;
  const animal = (((year - 4) % 12) + 12) % 12;
  // 0 鼠 4 龍 8 猴 → 水 · 1 牛 5 蛇 9 雞 → 金 · 2 虎 6 馬 10 狗 → 火 · 3 兔 7 羊 11 豬 → 木
  return (["water", "metal", "fire", "wood"] as const)[animal % 4];
}
