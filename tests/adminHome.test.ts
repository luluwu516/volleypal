import { describe, it, expect } from "vitest";
import { teamReviewSubtitle } from "../lib/adminHome";

describe("admin home team-review tile subtitle", () => {
  it("no teams yet", () => {
    expect(teamReviewSubtitle({ total: 0, unconfirmed: 0 })).toBe("尚無隊伍");
  });
  it("some teams still waiting for payment confirmation", () => {
    expect(teamReviewSubtitle({ total: 5, unconfirmed: 2 })).toBe("5 隊 · 2 隊待確認");
  });
  it("every team confirmed → just the total", () => {
    expect(teamReviewSubtitle({ total: 5, unconfirmed: 0 })).toBe("5 隊");
  });
  it("count query failed → text without numbers", () => {
    expect(teamReviewSubtitle(null)).toBe("確認付款、修改名單");
  });
});
