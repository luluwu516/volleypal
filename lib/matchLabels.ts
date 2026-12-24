/**
 * Display text for matches, team slots, referees and the format, generated
 * from the D20 structure. Never stored, never compared: v1 stored label
 * strings and matched on them, so renaming a label broke bracket advancement.
 *
 * D12 wording: tiers are 金級 / 銀級 / 銅級 with the places they decide
 * ("銀級（5-8 名）"). Below gold, a final or third-place match is named by its
 * places ("銀級 5-6 名") — players found "銀盃" unfamiliar in v1, and a place
 * says what's at stake. Gold keeps 決賽 / 季軍戰.
 */

import {
  TIERS,
  type Format,
  type KnockoutRound,
  type Source,
  type Tier,
  type TierFormat,
} from "./tournamentFormat";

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

/**
 * The first place a tier decides. Every tier above the last has exactly 4
 * teams (deriveFormat: 4/G ranks from each of G groups), so this needs no
 * format: gold 1, silver 5, bronze 9.
 */
function firstPlace(tier: Tier): number {
  return TIERS.indexOf(tier) * 4 + 1;
}

/** "5-6 名" for a final, "7-8 名" for a third-place match. */
function placesOf(tier: Tier, round: "final" | "third_place"): string {
  const p = firstPlace(tier) + (round === "final" ? 0 : 2);
  return `${p}-${p + 1} 名`;
}

/**
 * "A 組 #1", "金級準決賽 1 勝者"; 「待定」 when missing (a side cleared by
 * hand) or unrecognised.
 */
export function sourceLabel(from: Source | null | undefined): string {
  if (!from) return "待定";
  if (from.type === "group_rank") return `${from.group} 組 #${from.rank}`;
  if ((from.type === "winner" || from.type === "loser") && TIER[from.tier] && ROUND[from.round]) {
    return `${TIER[from.tier]}${ROUND[from.round]} ${from.slot} ${from.type === "winner" ? "勝者" : "敗者"}`;
  }
  return "待定";
}

/** Player-facing: "預賽 A 組", "金級準決賽", "金級決賽", "銀級 5-6 名". */
export function matchLabel(m: MatchPosition): string {
  if (m.stage === "group") return m.group_label ? `預賽 ${m.group_label} 組` : "預賽";
  if (!m.tier || !m.round || !TIER[m.tier]) return "淘汰賽";
  if (m.round === "semifinal" || m.tier === "gold") return `${TIER[m.tier]}${ROUND[m.round]}`;
  return `${TIER[m.tier]} ${placesOf(m.tier, m.round)}`;
}

/** Inside a tier's bracket section: "準決賽 2", "決賽", "7-8 名". */
export function bracketMatchTitle(m: Pick<MatchPosition, "tier" | "round" | "slot">): string {
  if (!m.tier || !m.round) return "";
  if (m.round === "semifinal") return `準決賽 ${m.slot}`;
  if (m.tier === "gold") return ROUND[m.round];
  return placesOf(m.tier, m.round);
}

/** A 4-team tier with no third-place match: its semi losers share a place. */
export function tiedPlacesLabel(tier: Tier): string {
  return `並列第 ${firstPlace(tier) + 2} 名`;
}

/** "9-12 名依預賽成績" — an unplayed tier (D19) or the ranks below bronze. */
export function byGroupRecordLabel(places: [number, number]): string {
  return `${places[0]}-${places[1]} 名依預賽成績`;
}

/** "銀級（5-8 名）" — D12's display name: the tier plus the places it decides. */
export function tierLabel(t: Pick<TierFormat, "tier" | "places">): string {
  return `${TIER[t.tier]}（${t.places[0]}-${t.places[1]} 名）`;
}

/** Human summary of what this configuration will actually play. */
export function describeFormat(f: Format): string {
  const parts = [
    `${f.numGroups} 組各 ${f.groupSize} 隊，${f.groupRounds === 2 ? "各打兩輪" : "單循環"} ${f.groupMatches} 場`,
  ];
  for (const t of f.tiers) {
    const range = `${t.places[0]}-${t.places[1]} 名`;
    if (!t.played) {
      parts.push(byGroupRecordLabel(t.places));
    } else if (t.size === 4 && !t.thirdPlace) {
      const skipped = t.tier === "gold" ? "季軍戰" : ` ${t.places[0] + 2}-${t.places[1]} 名戰`;
      parts.push(`${TIER[t.tier]}（${range}，不打${skipped}）`);
    } else {
      parts.push(tierLabel(t));
    }
  }
  if (f.unbracketed) parts.push(byGroupRecordLabel(f.unbracketed.places));
  return parts.join("；") + "。";
}

/**
 * Admin scoring screens. They showed the raw English phase on purpose (the
 * organizer's decision, see CLAUDE.md 用語慣例); this is its D20 equivalent.
 */
export function rawMatchLabel(m: MatchPosition): string {
  if (m.stage === "group") return `group ${m.group_label ?? "?"}`;
  return `${m.tier} ${m.round} ${m.slot}`;
}

/** The team's name when known, else where it will come from (待定 if nowhere). */
export function teamOrSource(
  id: string | null,
  from: Source | null | undefined,
  teams: { id: string; name: string }[],
): string {
  if (id) return teams.find((t) => t.id === id)?.name ?? id.slice(0, 6);
  return sourceLabel(from);
}

/**
 * The referee line: the team once known, the planned source (D13) until
 * then, else 現場協調 — sorted out on the spot. Admin screens also flag a
 * knockout match with neither as 「需要手動指派」 (needsManualReferee).
 */
export function refereeLabel(
  m: { stage: "group" | "knockout"; referee_team_id: string | null; referee_from: Source | null },
  teams: { id: string; name: string }[],
): string {
  if (m.referee_team_id) return teamOrSource(m.referee_team_id, null, teams);
  if (m.referee_from) return sourceLabel(m.referee_from);
  return "現場協調";
}

/** A knockout match still to play that has no referee and no plan (D13). */
export function needsManualReferee(m: {
  stage: "group" | "knockout";
  status: string;
  referee_team_id: string | null;
  referee_from: Source | null;
}): boolean {
  return (
    m.stage === "knockout" &&
    m.status !== "finished" &&
    m.status !== "canceled" &&
    !m.referee_team_id &&
    !m.referee_from
  );
}

/**
 * Where each group rank goes, indexed by rank - 1: "金級", "銀級", or "依成績"
 * for an unplayed tier and the ranks below bronze (D12, D19).
 */
export function rankDestinations(f: Format): { tier: Tier | null; label: string }[] {
  const out: { tier: Tier | null; label: string }[] = [];
  for (let rank = 1; rank <= f.groupSize; rank++) {
    const t = f.tiers.find((x) => rank >= x.ranks[0] && rank <= x.ranks[1]);
    out.push(t && t.played ? { tier: t.tier, label: TIER[t.tier] } : { tier: null, label: "依成績" });
  }
  return out;
}

const STATUS: Record<string, string> = {
  pending: "未開始",
  live: "進行中",
  finished: "已結束",
  canceled: "已取消",
};

/** Player-facing match status. */
export function statusLabel(status: string): string {
  return STATUS[status] ?? status;
}
