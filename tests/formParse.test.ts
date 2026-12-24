import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  extractRegistration,
  extractWaiver,
  normalizeEmail,
  normalizePosition,
  normalizeResponses,
  parseBirthday,
  registrationUpdatePatch,
} from "../lib/forms/parse";

const fullForm = {
  "姓名 / Legal Name": ["王小明"],
  "暱稱 / Preferred Name": ["Alex"],
  "Email": ["  Alex.Wang@Example.COM "],
  "電話": ["0900000000"],
  "生日": ["1990/06/15"],
  "性別": ["男"],
  "國籍": ["台灣"],
  "場上位置": ["舉球員 (Setter)"],
  "MBTI": ["intj"],
};

describe("normalizeEmail", () => {
  it("lower-cases and trims, and treats blank as missing", () => {
    expect(normalizeEmail("  A_B@X.com ")).toBe("a_b@x.com");
    expect(normalizeEmail("   ")).toBeNull();
    expect(normalizeEmail(null)).toBeNull();
  });
});

describe("normalizeResponses", () => {
  it("coerces scalars and nulls into string arrays", () => {
    expect(normalizeResponses({ a: "x", b: null, c: [1, null] })).toEqual({
      a: ["x"],
      b: [],
      c: ["1", ""],
    });
  });
});

describe("parseBirthday", () => {
  // These used to go through new Date(raw), which reads them as local
  // midnight: run with TZ=Asia/Taipei and every one came back a day early.
  it("reads the formats Google Forms uses, the same in every time zone", () => {
    expect(parseBirthday("1990-06-15")).toBe("1990-06-15");
    expect(parseBirthday("1990/06/15")).toBe("1990-06-15");
    expect(parseBirthday("6/15/1990")).toBe("1990-06-15");
    expect(parseBirthday("15/6/1990")).toBe("1990-06-15");
    expect(parseBirthday("Jun 15, 1990")).toBe("1990-06-15");
    expect(parseBirthday(" 1/1/2000 ")).toBe("2000-01-01");
  });

  it("first number ≤ 12 is month/day/year; otherwise day/month/year", () => {
    expect(parseBirthday("6/5/1990")).toBe("1990-06-05");
    expect(parseBirthday("13/5/1990")).toBe("1990-05-13");
  });

  it("two-digit years: < 50 is 20xx for month/day, < 30 for day/month", () => {
    expect(parseBirthday("6/15/90")).toBe("1990-06-15");
    expect(parseBirthday("6/15/45")).toBe("2045-06-15");
    expect(parseBirthday("15/6/45")).toBe("1945-06-15");
    expect(parseBirthday("15/6/29")).toBe("2029-06-15");
  });

  it("a date that doesn't exist is null, not rolled into the next month", () => {
    expect(parseBirthday("2/30/1990")).toBeNull();
    expect(parseBirthday("1990/02/30")).toBeNull();
    expect(parseBirthday("1990-04-31")).toBeNull();
    expect(parseBirthday("31/4/1990")).toBeNull();
    expect(parseBirthday("Feb 30, 1990")).toBeNull();
    expect(parseBirthday("30 Feb 1990")).toBeNull();
    expect(parseBirthday("1990/13/01")).toBeNull();
    expect(parseBirthday("abc")).toBeNull();
    expect(parseBirthday("")).toBeNull();
  });

  it("29 February only in a leap year", () => {
    expect(parseBirthday("1992-02-29")).toBe("1992-02-29");
    expect(parseBirthday("2/29/1992")).toBe("1992-02-29");
    expect(parseBirthday("Feb 29, 2000")).toBe("2000-02-29");
    expect(parseBirthday("1990-02-29")).toBeNull();
    expect(parseBirthday("29/2/1900")).toBeNull(); // 1900: not a leap year
  });

  it("a year below 100 is null, not read as 19xx", () => {
    expect(parseBirthday("0090-06-15")).toBeNull();
    expect(parseBirthday("6/15/0090")).toBeNull();
    expect(parseBirthday("0001-01-01")).toBeNull();
  });
});

describe("normalizePosition", () => {
  // A setter word with a negation is NOT a setter. This shipped broken once:
  // 「千萬不要讓我舉球」 was filed as a setter.
  it("reads the registration form's own options and negated setter answers", () => {
    expect(normalizePosition("舉球員 (Setter)")).toBe("setter");
    expect(normalizePosition("非舉球員 (Non-setter)")).toBe("any");
    expect(normalizePosition("千萬不要讓我舉球")).toBe("any");
    expect(normalizePosition("please don't make me setter")).toBe("any");
    expect(normalizePosition("主攻")).toBe("outside");
  });
});

describe("extractRegistration", () => {
  it("normalises every field of a complete form", () => {
    const r = extractRegistration(fullForm);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.fields).toEqual({
      name: "王小明",
      preferred_name: "Alex",
      gender: "male",
      birthday: "1990-06-15",
      position: "setter",
      mbti: "INTJ",
      email: "alex.wang@example.com",
      phone: "0900000000",
      is_taiwanese: true,
      asked_nationality: true,
      blood_type: null,
    });
  });

  it("reads every question of the form createForm.gs builds", () => {
    // The titles as the script writes them, with the answers a player
    // would give. A title renamed in the script, or an alias dropped from
    // the parser, fails here instead of on the live form.
    const answers: Record<string, string> = {
      "姓名 / Legal Name": "Wang Xiaoming",
      "暱稱 / Preferred Name": "Alex",
      Email: "Test-Player@Example.com",
      電話: "0900000000",
      性別: "女",
      國籍: "非台灣",
      場上位置: "舉球員 (Setter)",
      技術自評: "B",
      生日: "1990-06-15",
      MBTI: "INFP",
      血型: "AB",
    };
    const script = readFileSync(path.join(__dirname, "../google-apps-script/createForm.gs"), "utf8");
    const titles = [...script.matchAll(/\.setTitle\('([^']+)'\)/g)].map((m) => m[1]);
    expect(titles.sort()).toEqual(Object.keys(answers).sort());

    const r = extractRegistration(
      Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, [v]])),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.fields).toEqual({
      name: "Wang Xiaoming",
      preferred_name: "Alex",
      gender: "female",
      birthday: "1990-06-15",
      position: "setter",
      mbti: "INFP",
      email: "test-player@example.com",
      phone: "0900000000",
      is_taiwanese: false,
      asked_nationality: true,
      blood_type: "AB",
    });

    // The optional questions left blank, or answered 不知道.
    const blank = extractRegistration(
      Object.fromEntries(
        Object.entries({ ...answers, 生日: "", MBTI: "不知道", 血型: "不知道" }).map(([k, v]) => [k, [v]]),
      ),
    );
    expect(blank.ok && [blank.fields.birthday, blank.fields.mbti, blank.fields.blood_type]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("reads the optional blood type question (D23)", () => {
    const r = extractRegistration({ ...fullForm, "血型 Blood type": ["AB 型"] });
    expect(r.ok && r.fields.blood_type).toBe("AB");
    const unsure = extractRegistration({ ...fullForm, 血型: ["不知道"] });
    expect(unsure.ok && unsure.fields.blood_type).toBeNull();
  });

  it("turns a missing name into a review reason that lists the fields it saw", () => {
    const r = extractRegistration({ Email: ["a@b.c"], 生日: ["1990-01-01"] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("missing_name");
    expect(r.detail).toContain("Email");
    expect(r.detail).toContain("生日");
  });

  it("records when the form never asked about nationality", () => {
    const r = extractRegistration({ 姓名: ["A"] });
    expect(r.ok && r.fields.asked_nationality).toBe(false);
    expect(r.ok && r.fields.is_taiwanese).toBe(true);
  });
});

describe("registrationUpdatePatch", () => {
  it("only carries fields that came back with a value", () => {
    const r = extractRegistration({ 姓名: ["王小明"], Email: ["a@b.c"] });
    if (!r.ok) throw new Error("expected ok");
    expect(registrationUpdatePatch(r.fields)).toEqual({ name: "王小明" });
  });

  it("carries a blood type only when one was given", () => {
    const r = extractRegistration({ 姓名: ["A"], 血型: ["O"] });
    if (!r.ok) throw new Error("expected ok");
    expect(registrationUpdatePatch(r.fields).blood_type).toBe("O");
  });

  it("overwrites nationality only when the form asked", () => {
    const asked = extractRegistration({ 姓名: ["A"], 國籍: ["外籍"] });
    if (!asked.ok) throw new Error("expected ok");
    expect(registrationUpdatePatch(asked.fields).is_taiwanese).toBe(false);
  });

  it("never touches confirmation state", () => {
    const r = extractRegistration(fullForm);
    if (!r.ok) throw new Error("expected ok");
    const patch = registrationUpdatePatch(r.fields);
    expect(patch).not.toHaveProperty("is_active");
    expect(patch).not.toHaveProperty("confirmed_by");
    expect(patch).not.toHaveProperty("email");
  });
});

describe("extractWaiver", () => {
  it("extracts name and a normalised email", () => {
    expect(
      extractWaiver({ "Full Name": ["Wang"], "Email Address": ["W@X.COM"] }),
    ).toEqual({ name: "Wang", email: "w@x.com" });
  });

  it("still extracts with no email, so the waiver lands unmatched instead of lost", () => {
    expect(extractWaiver({ 姓名: ["Wang"] })).toEqual({ name: "Wang", email: null });
    expect(extractWaiver({})).toEqual({ name: null, email: null });
  });
});
