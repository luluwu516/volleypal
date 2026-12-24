import { describe, it, expect } from "vitest";
import {
  lunarYearOf,
  chineseZodiacTrine,
  LUNAR_TABLE_FIRST_YEAR,
  LUNAR_TABLE_LAST_YEAR,
} from "../lib/chineseZodiac";
import { normalizeBloodType } from "../lib/bloodType";
import {
  CLASSIFIERS,
  strategyParts,
  strategyLabel,
  GROUPING_STRATEGIES,
  classifiableFromRegistration,
  missingDataCounts,
} from "../lib/classifiers";

const day = (iso: string) => new Date(iso + "T12:00:00");

describe("生肖三合 (D23): the year turns at lunar new year", () => {
  it("the day before new year still belongs to the old year", () => {
    // 2024 new year: 2024-02-10. 2023 is 兔 (卯) → 亥卯未木局; 2024 is 龍 (辰) → 申子辰水局.
    expect(lunarYearOf(day("2024-02-09"))).toBe(2023);
    expect(lunarYearOf(day("2024-02-10"))).toBe(2024);
    expect(chineseZodiacTrine(day("2024-02-09"))).toBe("wood");
    expect(chineseZodiacTrine(day("2024-02-10"))).toBe("water");
  });

  it("an early new year: 1990-01-27 (蛇 → 馬)", () => {
    expect(chineseZodiacTrine(day("1990-01-26"))).toBe("metal"); // 1989 巳 → 巳酉丑金局
    expect(chineseZodiacTrine(day("1990-01-27"))).toBe("fire"); // 1990 午 → 寅午戌火局
  });

  it("a late new year: 1985-02-20 (鼠 → 牛)", () => {
    expect(chineseZodiacTrine(day("1985-02-19"))).toBe("water"); // 1984 子
    expect(chineseZodiacTrine(day("1985-02-20"))).toBe("metal"); // 1985 丑
  });

  it("the four trines are animals four years apart", () => {
    // 2000 龍, 2004 猴, 2008 鼠 → water; 2001 蛇, 2005 雞, 2009 牛 → metal …
    for (const [year, trine] of [
      [2000, "water"], [2004, "water"], [2008, "water"],
      [2001, "metal"], [2005, "metal"], [2009, "metal"],
      [2002, "fire"], [2006, "fire"], [2010, "fire"],
      [2003, "wood"], [2007, "wood"], [2011, "wood"],
    ] as const) {
      expect(chineseZodiacTrine(day(`${year}-06-01`)), String(year)).toBe(trine);
    }
  });

  it("the whole table agrees with ICU's Chinese calendar, 1930–2050", () => {
    // The code doesn't depend on ICU at runtime, but the test can: every day
    // of January–March (new year always falls in Jan 21 – Feb 20) must land
    // in the lunar year ICU says. Pins all 121 entries, not a sample.
    const icu = new Intl.DateTimeFormat("en-u-ca-chinese", { year: "numeric", timeZone: "UTC" });
    const wrong: string[] = [];
    for (let y = LUNAR_TABLE_FIRST_YEAR; y <= LUNAR_TABLE_LAST_YEAR; y++) {
      for (let t = Date.UTC(y, 0, 1); t < Date.UTC(y, 3, 1); t += 86_400_000) {
        const d = new Date(t);
        // relatedYear (the Gregorian year the lunar year starts in) isn't in
        // TypeScript's part types yet.
        const want = Number(icu.formatToParts(d).find((p) => (p.type as string) === "relatedYear")?.value);
        const got = lunarYearOf(new Date(y, d.getUTCMonth(), d.getUTCDate(), 12));
        // Before 1930's new year the table has no answer: null, by design.
        if (got === null && want === LUNAR_TABLE_FIRST_YEAR - 1) continue;
        if (got !== want) wrong.push(`${d.toISOString().slice(0, 10)}: ${got}, ICU ${want}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("outside the built-in table → null (treated as missing data)", () => {
    expect(LUNAR_TABLE_FIRST_YEAR).toBe(1930);
    expect(LUNAR_TABLE_LAST_YEAR).toBe(2050);
    expect(chineseZodiacTrine(day("1930-01-29"))).toBeNull(); // before 1930's new year
    expect(chineseZodiacTrine(day("1930-01-30"))).toBe("fire"); // 1930 午
    expect(chineseZodiacTrine(day("2051-03-01"))).toBeNull();
    expect(chineseZodiacTrine(null)).toBeNull();
    expect(chineseZodiacTrine(new Date(NaN))).toBeNull();
  });
});

describe("normalizeBloodType (D23 webhook)", () => {
  it.each([
    ["A", "A"], ["a", "A"], ["A型", "A"], ["A 型", "A"], ["a型", "A"],
    ["B", "B"], ["B型", "B"], ["O", "O"], ["o 型", "O"], ["Ｏ型", "O"],
    ["AB", "AB"], ["ab", "AB"], ["AB 型", "AB"], ["Ab型", "AB"], ["type AB", "AB"],
    ["不知道", null], ["不確定", null], ["unknown", null], ["", null], ["  ", null], ["C", null],
  ])("%s → %s", (raw, want) => {
    expect(normalizeBloodType(raw)).toBe(want);
  });
  it("null in, null out", () => expect(normalizeBloodType(null)).toBeNull());
});

describe("classifiers: player → category or null", () => {
  const p = (o: object) => ({ birthday: null, mbti: undefined, bloodType: undefined, ...o });

  it("星座象 from birthday", () => {
    expect(CLASSIFIERS.zodiac.classify(p({ birthday: day("1990-04-01") }))).toBe("fire");
    expect(CLASSIFIERS.zodiac.classify(p({}))).toBeNull();
    expect(CLASSIFIERS.zodiac.classify(p({ birthday: new Date(NaN) }))).toBeNull();
  });
  it("MBTI 氣質", () => {
    expect(CLASSIFIERS.mbti.classify(p({ mbti: "ENFP" }))).toBe("NF");
    expect(CLASSIFIERS.mbti.classify(p({}))).toBeNull();
  });
  it("生肖三合", () => {
    expect(CLASSIFIERS.chinese_zodiac.classify(p({ birthday: day("2024-02-10") }))).toBe("water");
    expect(CLASSIFIERS.chinese_zodiac.label("water")).toBe("水局");
  });
  it("血型", () => {
    expect(CLASSIFIERS.blood_type.classify(p({ bloodType: "AB" }))).toBe("AB");
    expect(CLASSIFIERS.blood_type.classify(p({}))).toBeNull();
    expect(CLASSIFIERS.blood_type.label("AB")).toBe("AB 型");
  });
  it("each names what is missing", () => {
    expect(CLASSIFIERS.zodiac.missingLabel(p({}))).toBe("未填生日");
    expect(CLASSIFIERS.chinese_zodiac.missingLabel(p({}))).toBe("未填生日");
    expect(CLASSIFIERS.mbti.missingLabel(p({}))).toBe("未填 MBTI");
    expect(CLASSIFIERS.blood_type.missingLabel(p({}))).toBe("未填血型");
  });
  it("a birthday outside the lunar table is 無法判斷生肖, not 未填生日", () => {
    const old = p({ birthday: day("1925-06-01") });
    expect(CLASSIFIERS.chinese_zodiac.classify(old)).toBeNull();
    expect(CLASSIFIERS.chinese_zodiac.missingLabel(old)).toBe("無法判斷生肖");
    // 星座 still reads it fine.
    expect(CLASSIFIERS.zodiac.classify(old)).not.toBeNull();
  });
});

describe("strategies = classifier × mode", () => {
  it("every strategy decomposes", () => {
    expect(GROUPING_STRATEGIES).toHaveLength(9);
    expect(strategyParts("balanced")).toEqual({ classifier: null, mode: "balanced" });
    expect(strategyParts("chinese_zodiac_together").classifier?.key).toBe("chinese_zodiac");
    expect(strategyParts("chinese_zodiac_together").mode).toBe("together");
    expect(strategyParts("blood_type_mixed").mode).toBe("mixed");
    expect(strategyParts("zodiac_mixed").classifier?.key).toBe("zodiac");
  });
  it("labels", () => {
    expect(strategyLabel("balanced")).toBe("均衡分隊");
    expect(strategyLabel("zodiac_together")).toBe("同星座象");
    expect(strategyLabel("chinese_zodiac_mixed")).toBe("打散生肖三合");
    expect(strategyLabel("blood_type_together")).toBe("同血型");
  });
});

describe("settings page: who on the roster lacks each classifier's data", () => {
  const reg = (birthday: string | null, mbti: string | null, blood: string | null) =>
    ({ birthday, mbti, blood_type: blood }) as Parameters<typeof classifiableFromRegistration>[0];

  it("reads a stored date as that calendar day", () => {
    // 1990-01-26 is before 1990 lunar new year (01-27): still 蛇 1989 → 金局.
    const p = classifiableFromRegistration(reg("1990-01-26", null, null));
    expect(CLASSIFIERS.chinese_zodiac.classify(p)).toBe("metal");
  });

  it("counts per classifier; a birthday outside the lunar table counts only for 生肖", () => {
    const counts = missingDataCounts([
      reg("1990-05-01", "INFP", "A"),
      reg(null, "INTJ", null),
      reg("1925-06-01", null, "O"),
      reg(null, null, null),
    ]);
    expect(counts).toEqual({ zodiac: 2, mbti: 2, chinese_zodiac: 3, blood_type: 2 });
  });
});
