import { describe, it, expect } from "vitest";
import { registrationModeLocked } from "../lib/registrationMode";

describe("registration_mode can't change once registration opens or anything is registered (D6)", () => {
  const now = new Date("2027-03-01T12:00:00Z");
  const OPENED = "報名已經開始，不能切換。要切換請先把報名開始時間改到以後";
  const HAS_ENTRIES = "已有報名資料，不能切換。要切換請先用「開始新一屆」清空報名";

  it("no opening time set, nothing registered → free to change (a new season clears both)", () => {
    expect(registrationModeLocked(null, false, now)).toBeNull();
  });
  it("opening time still ahead → free to change", () => {
    expect(registrationModeLocked("2027-03-02T00:00:00Z", false, now)).toBeNull();
  });
  it("at or after the opening time → locked", () => {
    expect(registrationModeLocked("2027-03-01T12:00:00Z", false, now)).toBe(OPENED);
    expect(registrationModeLocked("2027-02-01T00:00:00Z", false, now)).toBe(OPENED);
  });
  it("an unparseable stored time locks, rather than letting the mode flip mid-signup", () => {
    expect(registrationModeLocked("not a date", false, now)).toBe(OPENED);
  });
  it("registrations or teams exist, with no opening time set → locked (a form went live before the date was filled in)", () => {
    expect(registrationModeLocked(null, true, now)).toBe(HAS_ENTRIES);
  });
  it("registrations or teams exist, opening time still ahead → locked", () => {
    expect(registrationModeLocked("2027-03-02T00:00:00Z", true, now)).toBe(HAS_ENTRIES);
  });
  it("both reasons → the entries one, whose way out (a new season) also clears the time", () => {
    expect(registrationModeLocked("2027-02-01T00:00:00Z", true, now)).toBe(HAS_ENTRIES);
  });
});
