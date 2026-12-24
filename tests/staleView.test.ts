import { describe, expect, it } from "vitest";
import { staleView } from "@/lib/staleView";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("staleView", () => {
  it("phone A finished the match; phone B still shows it live → stale", () => {
    expect(staleView({ status: "live", winnerTeamId: null }, { status: "finished", winnerTeamId: A })).toBe(true);
  });

  it("finished with the other winner since this screen loaded → stale", () => {
    expect(staleView({ status: "finished", winnerTeamId: B }, { status: "finished", winnerTeamId: A })).toBe(true);
  });

  it("canceled on another phone while this one shows it live → stale", () => {
    expect(staleView({ status: "live", winnerTeamId: null }, { status: "canceled", winnerTeamId: null })).toBe(true);
  });

  it("the screen matches what's stored → not stale", () => {
    expect(staleView({ status: "live", winnerTeamId: null }, { status: "live", winnerTeamId: null })).toBe(false);
    expect(staleView({ status: "finished", winnerTeamId: A }, { status: "finished", winnerTeamId: A })).toBe(false);
  });
});
