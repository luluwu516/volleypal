import { describe, it, expect } from "vitest";
import { submittedAfterDeadline } from "../lib/forms/deadline";

describe("submittedAfterDeadline", () => {
  const closes = "2027-03-01T07:59:59.000Z";
  const received = "2027-03-05T00:00:00.000Z"; // well after: only a stand-in

  it("no deadline set → never late", () => {
    expect(submittedAfterDeadline("2030-01-01T00:00:00.000Z", received, null)).toBe(false);
    expect(submittedAfterDeadline("2030-01-01T00:00:00.000Z", received, undefined)).toBe(false);
  });

  it("one second before → on time", () => {
    expect(submittedAfterDeadline("2027-03-01T07:59:58.000Z", received, closes)).toBe(false);
  });

  it("exactly at the deadline → on time", () => {
    expect(submittedAfterDeadline(closes, received, closes)).toBe(false);
  });

  it("one second after → late", () => {
    expect(submittedAfterDeadline("2027-03-01T08:00:00.000Z", received, closes)).toBe(true);
  });

  it("judged by Google's submit time, not when it reached us", () => {
    // A missed row reconciliation brings in days later was still on time.
    expect(submittedAfterDeadline("2027-02-20T00:00:00.000Z", received, closes)).toBe(false);
  });

  it("no submitted_at → the server's receive time stands in", () => {
    expect(submittedAfterDeadline(null, received, closes)).toBe(true);
    expect(submittedAfterDeadline(undefined, "2027-02-20T00:00:00.000Z", closes)).toBe(false);
    expect(submittedAfterDeadline("", received, closes)).toBe(true);
  });

  it("compares instants, whatever the offset is written in", () => {
    // 2027-03-01 00:00:00 in Los Angeles (PST) = 08:00:00Z: one second late.
    expect(submittedAfterDeadline("2027-03-01T00:00:00-08:00", received, closes)).toBe(true);
    expect(submittedAfterDeadline("2027-03-01T15:59:59+08:00", received, closes)).toBe(false);
  });
});
