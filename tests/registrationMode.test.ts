import { describe, it, expect } from "vitest";
import { registrationModeLocked } from "../lib/registrationMode";

describe("registration_mode can't change once registration opens (D6)", () => {
  const now = new Date("2027-03-01T12:00:00Z");
  it("no opening time set → free to change (a new season clears it)", () => {
    expect(registrationModeLocked(null, now)).toBe(false);
  });
  it("opening time still ahead → free to change", () => {
    expect(registrationModeLocked("2027-03-02T00:00:00Z", now)).toBe(false);
  });
  it("at or after the opening time → locked", () => {
    expect(registrationModeLocked("2027-03-01T12:00:00Z", now)).toBe(true);
    expect(registrationModeLocked("2027-02-01T00:00:00Z", now)).toBe(true);
  });
  it("an unparseable stored time locks, rather than letting the mode flip mid-signup", () => {
    expect(registrationModeLocked("not a date", now)).toBe(true);
  });
});
