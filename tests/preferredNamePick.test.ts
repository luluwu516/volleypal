import { describe, it, expect } from "vitest";
// Imports the PRODUCTION alias list, not a copy. A local copy would keep
// passing if someone re-added the bare "preferred" alias upstream, which is
// precisely the regression these cases exist to catch.
import { extractRegistration, pick, pickName, PREFERRED_NAME_ALIASES } from "../lib/forms/parse";

describe("pick(preferred_name aliases)", () => {
  it("returns nickname when set on the intended field", () => {
    const responses = {
      "姓名 / Legal Name": ["Wang Xiaoming"],
      "暱稱 / Preferred Name": ["Alex"],
      "場上偏好位置 (Preferred Position)": ["可以舉球 (I can set)"],
    };
    expect(pick(responses, PREFERRED_NAME_ALIASES)).toBe("Alex");
  });

  it("returns null when nickname is blank, even if position field contains 'Preferred'", () => {
    // The bug: bare "preferred" alias substring-matched
    // 「場上偏好位置 (Preferred Position)」 and imported the position
    // answer as the player's nickname. Locking the fix.
    const responses = {
      "姓名 / Legal Name": ["Wang Xiaoming"],
      "暱稱 / Preferred Name": [""],
      "場上偏好位置 (Preferred Position)": ["千萬不要讓我舉球 (I am not setting)"],
    };
    expect(pick(responses, PREFERRED_NAME_ALIASES)).toBe(null);
  });

  it("returns null when the nickname field is entirely absent from the form", () => {
    const responses = {
      "姓名 / Legal Name": ["Wang Xiaoming"],
      "場上偏好位置 (Preferred Position)": ["可以舉球 (I can set)"],
    };
    expect(pick(responses, PREFERRED_NAME_ALIASES)).toBe(null);
  });

  it("matches nickname titles that don't include the English label", () => {
    const responses = {
      "姓名": ["王小明"],
      "暱稱": ["小明"],
    };
    expect(pick(responses, PREFERRED_NAME_ALIASES)).toBe("小明");
  });
});

describe("pickName (legal name)", () => {
  it("skips the nickname question when it comes before the name question", () => {
    // "name" is a substring of "Preferred Name" and "Nickname": with the
    // nickname asked first, a plain alias pick returned the nickname.
    const responses = {
      "暱稱 / Preferred Name": ["Alex"],
      "Nickname": ["Al"],
      "姓名 / Legal Name": ["Wang Xiaoming"],
    };
    expect(pickName(responses)).toBe("Wang Xiaoming");
    const r = extractRegistration(responses);
    expect(r.ok && r.fields.name).toBe("Wang Xiaoming");
    expect(r.ok && r.fields.preferred_name).toBe("Alex");
  });

  it("still finds a legal-name title that itself contains a nickname alias", () => {
    // 「英文名」 is a nickname alias, but here it's part of the legal-name title.
    expect(pickName({ "姓名（中文或英文名）": ["王小明"] })).toBe("王小明");
  });
});
