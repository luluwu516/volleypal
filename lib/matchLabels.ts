/**
 * Display text for matches and their team slots, generated from the D20
 * structure. Never stored, never compared: v1 stored label strings and
 * matched on them, so renaming a label broke bracket advancement.
 *
 * Interim wording. The full player-facing terms ("金級（1-4 名）" with
 * places, tied places for skipped matches) come with the bracket UI step;
 * this keeps every screen readable until then.
 */

import type { KnockoutRound, Source, Tier } from "./tournamentFormat";

const TIER: Record<Tier, string> = { gold: "金級", silver: "銀級", bronze: "銅級" };
const ROUND: Record<KnockoutRound, string> = {
  semifinal: "準決賽",
  final: "決賽",
  third_place: "季軍戰",
};

export interface MatchPosition {
  stage: "group" | "knockout";
  group_label: string | null;
  tier: Tier | null;
  round: KnockoutRound | null;
  slot: number;
}

/** "A 組 #1", "金級準決賽 1 勝者"; "TBD" when missing or unrecognised. */
export function sourceLabel(from: Source | null | undefined): string {
  if (!from) return "TBD";
  if (from.type === "group_rank") return `${from.group} 組 #${from.rank}`;
  if ((from.type === "winner" || from.type === "loser") && TIER[from.tier] && ROUND[from.round]) {
    return `${TIER[from.tier]}${ROUND[from.round]} ${from.slot} ${from.type === "winner" ? "勝者" : "敗者"}`;
  }
  return "TBD";
}

/** Player-facing: "預賽 A 組", "金級準決賽", "銀級決賽". */
export function matchLabel(m: MatchPosition): string {
  if (m.stage === "group") return m.group_label ? `預賽 ${m.group_label} 組` : "預賽";
  if (m.tier && m.round) return `${TIER[m.tier]}${ROUND[m.round]}`;
  return "淘汰賽";
}

/**
 * Admin scoring screens. They showed the raw English phase on purpose (the
 * organizer's decision, see CLAUDE.md 用語慣例); this is its D20 equivalent.
 */
export function rawMatchLabel(m: MatchPosition): string {
  if (m.stage === "group") return `group ${m.group_label ?? "?"}`;
  return `${m.tier} ${m.round} ${m.slot}`;
}

/** The team's name when known, else where it will come from. */
export function teamOrSource(
  id: string | null,
  from: Source | null | undefined,
  teams: { id: string; name: string }[],
): string {
  if (id) return teams.find((t) => t.id === id)?.name ?? id.slice(0, 6);
  return sourceLabel(from);
}
