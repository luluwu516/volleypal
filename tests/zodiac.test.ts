import { describe, it, expect } from "vitest";
import {
  signFromBirthday,
  elementFromBirthday,
  SIGN_TO_ELEMENT,
} from "../lib/zodiac";

describe("signFromBirthday", () => {
  // Both sides of all 12 boundaries: every boundary changes the element, so
  // a typo in SIGN_RANGES puts players on the wrong team.
  const cases: Array<[string, ReturnType<typeof signFromBirthday>]> = [
    ["1990-01-19", "capricorn"], ["1990-01-20", "aquarius"],
    ["1990-02-18", "aquarius"], ["1990-02-19", "pisces"],
    ["1990-03-20", "pisces"], ["1990-03-21", "aries"],
    ["1990-04-19", "aries"], ["1990-04-20", "taurus"],
    ["1990-05-20", "taurus"], ["1990-05-21", "gemini"],
    ["1990-06-20", "gemini"], ["1990-06-21", "cancer"],
    ["1990-07-22", "cancer"], ["1990-07-23", "leo"],
    ["1990-08-22", "leo"], ["1990-08-23", "virgo"],
    ["1990-09-22", "virgo"], ["1990-09-23", "libra"],
    ["1990-10-22", "libra"], ["1990-10-23", "scorpio"],
    ["1990-11-21", "scorpio"], ["1990-11-22", "sagittarius"],
    ["1990-12-21", "sagittarius"], ["1990-12-22", "capricorn"],
    ["1992-02-29", "pisces"], // a real 29 February (1992 is a leap year)
  ];
  it.each(cases)("maps %s -> %s", (date, expected) => {
    expect(signFromBirthday(new Date(date + "T12:00:00"))).toBe(expected);
  });
});

describe("elementFromBirthday", () => {
  it("returns the correct element for each sign group", () => {
    expect(elementFromBirthday(new Date("1990-03-21T12:00:00"))).toBe("fire");
    expect(elementFromBirthday(new Date("1990-05-15T12:00:00"))).toBe("earth");
    expect(elementFromBirthday(new Date("1990-06-15T12:00:00"))).toBe("air");
    expect(elementFromBirthday(new Date("1990-07-01T12:00:00"))).toBe("water");
  });
});

describe("SIGN_TO_ELEMENT", () => {
  it("has 3 signs per element", () => {
    const counts: Record<string, number> = {};
    for (const el of Object.values(SIGN_TO_ELEMENT)) {
      counts[el] = (counts[el] ?? 0) + 1;
    }
    expect(counts).toEqual({ fire: 3, earth: 3, air: 3, water: 3 });
  });
});
