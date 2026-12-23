import { describe, it, expect } from "vitest";
import { extractTeamRegistration, sameReplacementPlan, teamSizeIssue } from "../lib/forms/teamForm";
import { REVIEW_REASON_LABEL, FORCEABLE_REASONS } from "../lib/forms/review";

/** What createCaptainTeamForm.gs's form sends (namedValues). */
const base = (): Record<string, string[]> => ({
  隊伍名稱: ["  排球好朋友 "],
  隊長姓名: ["王小明"],
  "隊長 Email": ["Captain@Example.com "],
  隊長電話: ["0912345678"],
  隊長性別: ["男"],
  隊長國籍: ["台灣"],
  "隊員 2 姓名": ["李大華"],
  "隊員 2 Email": ["lee@example.com"],
  "隊員 2 性別": ["女"],
  "隊員 2 國籍": ["非台灣"],
  "隊員 3 姓名": ["陳小美"],
  "隊員 3 Email": ["chen@example.com"],
  "隊員 3 性別": ["女"],
  "隊員 3 國籍": ["台灣"],
  // Unused slots come through blank.
  "隊員 4 姓名": [""],
  "隊員 4 Email": [""],
  "隊員 4 性別": [""],
  "隊員 4 國籍": [""],
});

describe("extractTeamRegistration (D7 team form)", () => {
  it("reads the team, the captain as the first member, and every filled slot", () => {
    const r = extractTeamRegistration(base());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.team.name).toBe("排球好朋友");
    expect(r.team.members).toEqual([
      { name: "王小明", email: "captain@example.com", phone: "0912345678", gender: "male", is_taiwanese: true, is_captain: true },
      { name: "李大華", email: "lee@example.com", phone: null, gender: "female", is_taiwanese: false, is_captain: false },
      { name: "陳小美", email: "chen@example.com", phone: null, gender: "female", is_taiwanese: true, is_captain: false },
    ]);
  });

  it("tolerates title spacing / case and gaps in the numbering", () => {
    const r = extractTeamRegistration({
      隊伍名稱: ["A"],
      隊長姓名: ["甲"],
      "隊長 email": ["a@x.com"],
      "隊員7姓名": ["乙"],
      "隊員7 EMAIL": ["b@x.com"],
      "隊員 12 姓名": ["丙"],
      "隊員 12 Email": ["c@x.com"],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.team.members.map((m) => m.name)).toEqual(["甲", "乙", "丙"]);
    // Unanswered gender / nationality: unknown gender, Taiwanese (the safe default).
    expect(r.team.members[1]).toMatchObject({ gender: null, is_taiwanese: true });
  });

  it("missing team name or captain name → missing_name", () => {
    const noTeam = base();
    noTeam["隊伍名稱"] = [" "];
    expect(extractTeamRegistration(noTeam)).toMatchObject({ ok: false, reason: "missing_name" });
    const noCaptain = base();
    delete noCaptain["隊長姓名"];
    expect(extractTeamRegistration(noCaptain)).toMatchObject({ ok: false, reason: "missing_name" });
  });

  it("a member (captain included) with a name but no email → missing_member_email, naming them", () => {
    const r = base();
    r["隊員 3 Email"] = [""];
    const out = extractTeamRegistration(r);
    expect(out).toMatchObject({ ok: false, reason: "missing_member_email" });
    if (!out.ok) expect(out.detail).toContain("陳小美");
    const c = base();
    c["隊長 Email"] = [""];
    expect(extractTeamRegistration(c)).toMatchObject({ ok: false, reason: "missing_member_email" });
  });

  it("an email without a name is a blank slot only if everything is blank; otherwise missing_name", () => {
    const r = base();
    r["隊員 4 Email"] = ["ghost@example.com"];
    const out = extractTeamRegistration(r);
    expect(out).toMatchObject({ ok: false, reason: "missing_name" });
    if (!out.ok) expect(out.detail).toContain("隊員 4");
  });

  it("the same email twice on one roster (case-insensitive) → duplicate_email_in_roster", () => {
    const r = base();
    r["隊員 3 Email"] = ["LEE@example.com"];
    const out = extractTeamRegistration(r);
    expect(out).toMatchObject({ ok: false, reason: "duplicate_email_in_roster" });
    if (!out.ok) expect(out.detail).toContain("lee@example.com");
  });
});

describe("teamSizeIssue (D7 roster bounds)", () => {
  it("null inside the bounds, inclusive", () => {
    expect(teamSizeIssue(6, 6, 12)).toBeNull();
    expect(teamSizeIssue(12, 6, 12)).toBeNull();
  });
  it("says how far off, below and above", () => {
    expect(teamSizeIssue(3, 6, 12)).toBe("名單 3 人，少於下限 6 人");
    expect(teamSizeIssue(13, 6, 12)).toBe("名單 13 人，超過上限 12 人");
  });
});

describe("review vocabulary for team registrations (D21)", () => {
  it("every new reason has an admin-facing label", () => {
    for (const r of [
      "duplicate_team",
      "email_in_other_team",
      "team_size_out_of_range",
      "missing_member_email",
      "duplicate_email_in_roster",
      "wrong_form_for_mode",
    ]) {
      expect(REVIEW_REASON_LABEL[r], r).toBeTruthy();
    }
  });
  it("only duplicate_team can be applied (= replace the roster); the others can't", () => {
    expect(FORCEABLE_REASONS.has("duplicate_team")).toBe(true);
    for (const r of ["email_in_other_team", "team_size_out_of_range", "missing_member_email", "duplicate_email_in_roster"]) {
      expect(FORCEABLE_REASONS.has(r), r).toBe(false);
    }
  });
});

describe("sameReplacementPlan: what the admin saw is what will happen", () => {
  const plan = {
    kept: [{ name: "王", email: "a1@x.com", oldName: "王" }],
    added: [{ name: "林", email: "a4@x.com" }],
    removed: [{ name: "陳", email: "a3@x.com" }],
  };
  it("same emails in each list, any order → same", () => {
    expect(
      sameReplacementPlan(plan, { kept: ["a1@x.com"], added: ["a4@x.com"], removed: ["a3@x.com"] }),
    ).toBe(true);
    const two = { ...plan, kept: [...plan.kept, { name: "李", email: "a2@x.com", oldName: "李" }] };
    expect(sameReplacementPlan(two, { kept: ["a2@x.com", "a1@x.com"], added: ["a4@x.com"], removed: ["a3@x.com"] })).toBe(true);
  });
  it("someone moved between lists, or appeared since → different", () => {
    expect(sameReplacementPlan(plan, { kept: ["a1@x.com"], added: ["a4@x.com"], removed: [] })).toBe(false);
    expect(sameReplacementPlan(plan, { kept: [], added: ["a4@x.com", "a1@x.com"], removed: ["a3@x.com"] })).toBe(false);
    expect(
      sameReplacementPlan(plan, { kept: ["a1@x.com"], added: ["a4@x.com"], removed: ["a3@x.com", "a9@x.com"] }),
    ).toBe(false);
  });
});
