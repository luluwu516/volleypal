import { describe, expect, it } from "vitest";
import { intInputIssue, parseIntInput } from "@/lib/intInput";

describe("parseIntInput", () => {
  it.each([
    ["", null],
    ["  ", null],
    ["0", 0],
    ["3", 3],
    ["02", 2],
    ["-1", -1],
    ["1.5", null],
    ["1e2", null],
    ["abc", null],
  ])("%j → %j", (raw, expected) => {
    expect(parseIntInput(raw)).toBe(expected);
  });
});

describe("intInputIssue", () => {
  it("asks for a blank field and for an integer, and leaves the range alone", () => {
    expect(intInputIssue("場地數", "")).toBe("請填寫場地數");
    expect(intInputIssue("場地數", "1.5")).toBe("場地數要填整數");
    expect(intInputIssue("場地數", "0")).toBeNull();
    expect(intInputIssue("場地數", "-1")).toBeNull();
  });
});
