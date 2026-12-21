import { describe, expect, it } from "vitest";
import { newPinProblem } from "../lib/auth/pinRules";

describe("newPinProblem", () => {
  it("accepts 6–12 digits", () => {
    expect(newPinProblem("123456")).toBeNull();
    expect(newPinProblem("012345678901")).toBeNull();
  });

  it("rejects v1-length PINs for new admins", () => {
    expect(newPinProblem("1234")).toBe("PIN 至少 6 位數");
    expect(newPinProblem("12345")).toBe("PIN 至少 6 位數");
  });

  it("rejects non-digits and overlong PINs", () => {
    expect(newPinProblem("12345a")).toBe("PIN 只能是數字");
    expect(newPinProblem(" 123456")).toBe("PIN 只能是數字");
    expect(newPinProblem("")).toBe("PIN 只能是數字");
    expect(newPinProblem("1234567890123")).toBe("PIN 最多 12 位數");
  });
});
