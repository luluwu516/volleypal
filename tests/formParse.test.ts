import { describe, expect, it } from "vitest";
import {
  extractRegistration,
  extractWaiver,
  normalizeEmail,
  normalizeResponses,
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
