import { describe, expect, it } from "vitest";
import type { Waiver } from "../lib/db/types";
import {
  countsAsSigned,
  signedAtOf,
  splitUnmatched,
  waiversByRegistration,
} from "../lib/waivers";

let n = 0;
function w(over: Partial<Waiver>): Waiver {
  n += 1;
  return {
    id: `w${n}`,
    tournament_id: "t",
    submission_id: null,
    email: null,
    name: null,
    signed_at: "2026-10-01T10:00:00+00:00",
    registration_id: null,
    match_method: null,
    matched_by: null,
    matched_at: null,
    archived_at: null,
    archived_by: null,
    created_at: "2026-10-01T10:00:00+00:00",
    ...over,
  };
}

describe("countsAsSigned", () => {
  it("needs a match and no archive", () => {
    expect(countsAsSigned(w({ registration_id: "r1", match_method: "manual" }))).toBe(true);
    expect(countsAsSigned(w({}))).toBe(false);
    expect(
      countsAsSigned(
        w({ registration_id: "r1", match_method: "manual", archived_at: "2026-10-02T00:00:00+00:00" }),
      ),
    ).toBe(false);
  });
});

describe("waiversByRegistration / signedAtOf", () => {
  it("groups matched waivers and reports the earliest signature", () => {
    const by = waiversByRegistration([
      w({ registration_id: "r1", match_method: "auto_email", signed_at: "2026-10-05T00:00:00+00:00" }),
      w({ registration_id: "r1", match_method: "manual", signed_at: "2026-10-03T00:00:00+00:00" }),
      w({ registration_id: "r2", match_method: "auto_email" }),
      w({}), // unmatched
    ]);
    expect(by.get("r1")!.map((x) => x.signed_at)).toEqual([
      "2026-10-03T00:00:00+00:00",
      "2026-10-05T00:00:00+00:00",
    ]);
    expect(signedAtOf(by, "r1")).toBe("2026-10-03T00:00:00+00:00");
    expect(by.get("r2")).toHaveLength(1);
    expect(signedAtOf(by, "nobody")).toBeNull();
  });

  it("an unmatched waiver signs nobody — the undo for a wrong match", () => {
    const wrong = w({ registration_id: "r1", match_method: "manual" });
    expect(signedAtOf(waiversByRegistration([wrong]), "r1")).not.toBeNull();
    const undone = { ...wrong, registration_id: null, match_method: null };
    expect(signedAtOf(waiversByRegistration([undone]), "r1")).toBeNull();
  });
});

describe("splitUnmatched", () => {
  it("separates open from archived, oldest first, and skips matched rows", () => {
    const late = w({ signed_at: "2026-10-09T00:00:00+00:00" });
    const early = w({ signed_at: "2026-10-01T00:00:00+00:00" });
    const gone = w({ archived_at: "2026-10-10T00:00:00+00:00" });
    const matched = w({ registration_id: "r1", match_method: "auto_email" });
    const { open, archived } = splitUnmatched([late, matched, gone, early]);
    expect(open.map((x) => x.id)).toEqual([early.id, late.id]);
    expect(archived.map((x) => x.id)).toEqual([gone.id]);
  });
});
