import type { Match, MatchSet, Team } from "@/lib/db/types";
import { fmtTime } from "@/lib/formatTime";

interface Props {
  matches: Match[];
  matchSets: MatchSet[];
  teams: Team[];
  /** Team IDs in this group, in the order to display. */
  groupTeamIds: string[];
}

interface CellResult {
  id: string;
  setsForRow: number;
  setsForCol: number;
  status: Match["status"];
  /** Finished and the row team is the recorded winner. */
  rowWon: boolean;
  scheduledAt: string | null;
}

/**
 * Every match between the two teams, earliest first: a double round robin
 * has two. The winner is the recorded one, not the set count: a
 * time-limited group match can end 1:1 and be won on points.
 */
export function findCells(
  matches: Match[],
  setsByMatch: Map<string, MatchSet[]>,
  rowTeamId: string,
  colTeamId: string,
): CellResult[] {
  return matches
    .filter(
      (m) =>
        (m.team_a_id === rowTeamId && m.team_b_id === colTeamId) ||
        (m.team_a_id === colTeamId && m.team_b_id === rowTeamId),
    )
    .sort((x, y) => (x.scheduled_at ?? "").localeCompare(y.scheduled_at ?? ""))
    .map((m) => {
      let setsForA = 0;
      let setsForB = 0;
      for (const s of setsByMatch.get(m.id) ?? []) {
        if (s.score_a > s.score_b) setsForA++;
        else if (s.score_b > s.score_a) setsForB++;
      }
      const rowIsA = m.team_a_id === rowTeamId;
      return {
        id: m.id,
        setsForRow: rowIsA ? setsForA : setsForB,
        setsForCol: rowIsA ? setsForB : setsForA,
        status: m.status,
        rowWon: m.status === "finished" && m.winner_team_id === rowTeamId,
        scheduledAt: m.scheduled_at,
      };
    });
}

/** One match inside a cell. */
function CellLine({ cell }: { cell: CellResult }) {
  const time = cell.scheduledAt ? fmtTime(cell.scheduledAt) : null;
  if (cell.status === "canceled") {
    return (
      <div>
        <div className="text-red-300/70 line-through">—</div>
        <div className="text-[9px] text-red-300/70">已取消</div>
      </div>
    );
  }
  return (
    <div>
      {cell.status === "pending" ? (
        <div className="text-muted-foreground">—</div>
      ) : (
        <div
          className={
            cell.status === "finished"
              ? cell.rowWon
                ? "text-amber-300 font-semibold"
                : "text-muted-foreground"
              : "text-brand-soft"
          }
        >
          {cell.setsForRow}-{cell.setsForCol}
        </div>
      )}
      {time && <div className="text-[9px] text-muted-foreground/60">{time}</div>}
    </div>
  );
}

export function RoundRobinMatrix({
  matches,
  matchSets,
  teams,
  groupTeamIds,
}: Props) {
  if (groupTeamIds.length === 0) {
    return (
      <p className="text-sm text-muted-foreground text-center py-6">
        尚未分組
      </p>
    );
  }

  const teamById = new Map(teams.map((t) => [t.id, t]));
  // Build a per-match index of sets for O(1) lookup
  const setsByMatch = new Map<string, MatchSet[]>();
  for (const s of matchSets) {
    const list = setsByMatch.get(s.match_id) ?? [];
    list.push(s);
    setsByMatch.set(s.match_id, list);
  }

  const labels = groupTeamIds.map(
    (id) => teamById.get(id)?.name ?? id.slice(0, 4),
  );

  return (
    <div className="rounded-lg border overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="bg-muted/40 text-muted-foreground uppercase">
          <tr>
            <th className="text-left px-2 py-2 font-normal w-[28%]"> </th>
            {labels.map((l, i) => (
              <th
                key={groupTeamIds[i]}
                className="text-center px-1 py-2 font-normal truncate"
              >
                {l}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groupTeamIds.map((rowId, i) => (
            <tr key={rowId} className="border-t border-border/50">
              <td className="text-left px-2 py-2 font-medium truncate">
                {labels[i]}
              </td>
              {groupTeamIds.map((colId) => {
                if (rowId === colId) {
                  return (
                    <td
                      key={colId}
                      className="text-center px-1 py-2 text-muted-foreground/40 bg-muted/20"
                    >
                      ■
                    </td>
                  );
                }
                const cells = findCells(matches, setsByMatch, rowId, colId);
                if (cells.length === 0) {
                  return (
                    <td
                      key={colId}
                      className="text-center px-1 py-2 text-muted-foreground/40"
                    >
                      —
                    </td>
                  );
                }
                return (
                  <td
                    key={colId}
                    className="text-center px-1 py-1.5 tabular-nums"
                  >
                    <div className="flex flex-col gap-1">
                      {cells.map((c) => (
                        <CellLine key={c.id} cell={c} />
                      ))}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
