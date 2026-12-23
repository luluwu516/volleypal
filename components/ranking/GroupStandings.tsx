import type { RankRule, StandingRow } from "@/lib/ranking";
import type { Team } from "@/lib/db/types";
import type { Tier } from "@/lib/tournamentFormat";

/** Where a group rank goes after the group stage (D12): a tier's knockout,
 *  or a place by group record. */
export interface RankDestination {
  tier: Tier | null;
  label: string;
}

interface Props {
  standings: StandingRow[];
  teams: Team[];
  /** Indexed by rank - 1. Omitted (no schedule format) → no tier marks. */
  destinations?: RankDestination[];
  /** The rule these standings were ranked by; "v1" only in 2026 archives. */
  rule?: RankRule;
}

const CHIP: Record<Tier, string> = {
  gold: "text-amber-300 border-amber-400/40",
  silver: "text-slate-300 border-slate-300/30",
  bronze: "text-orange-400 border-orange-700/40",
};

// v1 drew one 晉級線 under #2 (two groups of four, the top two to the title
// bracket). In v2 every rank goes somewhere, so each row says where, and a
// line separates the tiers.
export function GroupStandings({ standings, teams, destinations, rule }: Props) {
  const teamName = (id: string) =>
    teams.find((t) => t.id === id)?.name ?? id.slice(0, 6);
  return (
    <div className="rounded-lg border overflow-hidden">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-xs uppercase text-muted-foreground">
          <tr>
            <th className="text-left px-3 py-2">#</th>
            <th className="text-left px-3 py-2">隊伍</th>
            <th className="text-center px-2 py-2">勝</th>
            <th className="text-center px-2 py-2">負</th>
            <th className="text-center px-2 py-2">局</th>
            <th className="text-center px-2 py-2">分</th>
          </tr>
        </thead>
        <tbody>
          {standings.map((s, i) => {
            const dest = destinations?.[i];
            const next = destinations?.[i + 1];
            const isPromotionEdge = !!dest && !!next && dest.label !== next.label;
            return (
              <tr
                key={s.teamId}
                className={`border-t border-border/50 ${
                  isPromotionEdge ? "border-b-2 border-b-amber-400" : ""
                }`}
              >
                <td className="px-3 py-2 text-muted-foreground">{i + 1}</td>
                <td className="px-3 py-2 font-medium">
                  <span className="break-words">{teamName(s.teamId)}</span>
                  {dest && (
                    <span
                      className={`ml-1.5 inline-block rounded border px-1 text-[10px] font-normal whitespace-nowrap ${
                        dest.tier ? CHIP[dest.tier] : "text-muted-foreground border-border/60"
                      }`}
                    >
                      {dest.label}
                    </span>
                  )}
                  {s.tie && (
                    <span
                      className={`ml-1.5 inline-block rounded border px-1 text-[10px] font-normal whitespace-nowrap ${
                        s.tie.decided
                          ? "text-muted-foreground border-border/60"
                          : "text-amber-300 border-amber-400/50"
                      }`}
                    >
                      {s.tie.decided ? "主辦決定" : "同分，待主辦決定"}
                    </span>
                  )}
                </td>
                <td className="text-center px-2 py-2">{s.wins}</td>
                <td className="text-center px-2 py-2">{s.losses}</td>
                <td className="text-center px-2 py-2 tabular-nums whitespace-nowrap">
                  {s.setsWon}:{s.setsLost}
                </td>
                <td className="text-center px-2 py-2 tabular-nums whitespace-nowrap">
                  {s.pointsWon}:{s.pointsLost}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground px-3 py-1.5 border-t border-border/30">
        {rule === "v1"
          ? "依當年規則排名：勝場 → 總得分 → 局數比 → 得失分比"
          : "排名依序比：勝場 → 同勝場隊伍之間的對戰 → 局數比（贏局 ÷ 輸局）→ 得失分比（得分 ÷ 失分）"}
      </p>
    </div>
  );
}
