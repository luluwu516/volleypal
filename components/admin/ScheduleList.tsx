import type { Match, Team } from "@/lib/db/types";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/EmptyState";
import { fmtTime } from "@/lib/formatTime";
import { RefereePicker } from "@/components/admin/RefereePicker";
import { CancelMatchButton } from "@/components/admin/CancelMatchButton";
import { RestoreMatchButton } from "@/components/admin/RestoreMatchButton";
import { KnockoutTeamPicker } from "@/components/admin/KnockoutTeamPicker";
import { matchLabel, refereeLabel, statusLabel, teamOrSource } from "@/lib/matchLabels";

// Player-facing labels come from lib/matchLabels, generated from the match's
// D20 position. The scoring screens deliberately show the raw English
// position instead (rawMatchLabel): an admin-only display.

export function ScheduleList({
  matches,
  teams,
  editable = false,
}: {
  matches: Match[];
  /** Names for every match; on the admin page also the teams the pickers offer. */
  teams: Team[];
  editable?: boolean;
}) {
  if (matches.length === 0) {
    return (
      <EmptyState
        glyph="📅"
        title="尚未生成賽程"
        body={
          editable
            ? "填好上方的場地數、每場長度、起始時間,按下「生成賽程」就會自動排出小組賽 + 淘汰賽。"
            : "主辦還沒排定賽程,排好後這裡就會顯示每個場地的對戰時間。"
        }
      />
    );
  }

  // Group by scheduled_at (time slot) for readability
  const bySlot = new Map<string, Match[]>();
  for (const m of matches) {
    const key = m.scheduled_at ?? "tbd";
    const list = bySlot.get(key) ?? [];
    list.push(m);
    bySlot.set(key, list);
  }
  const slots = [...bySlot.entries()].sort(([a], [b]) => a.localeCompare(b));
  const canceledCount = matches.filter((m) => m.status === "canceled").length;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        共 {matches.length} 場
        {canceledCount > 0 && (
          <span className="text-red-300/80">
            {" "}
            · {canceledCount} 場已取消
          </span>
        )}
      </p>
      {slots.map(([slotKey, slotMatches]) => (
        <div key={slotKey}>
          <p className="text-xs uppercase tracking-wider text-muted-foreground mb-1.5">
            {slotKey === "tbd" ? "—" : fmtTime(slotKey)}
          </p>
          <div className="rounded-lg border divide-y divide-border/50">
            {slotMatches
              .sort((a, b) => (a.court ?? 0) - (b.court ?? 0))
              .map((m) => {
                const isCanceled = m.status === "canceled";
                return (
                <div
                  key={m.id}
                  className={`p-2.5 flex flex-col gap-1 ${
                    isCanceled ? "opacity-60" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs text-muted-foreground tabular-nums w-12 shrink-0">
                        C{m.court ?? "?"}
                      </span>
                      <Badge variant="outline" className="text-[10px] shrink-0">
                        {matchLabel(m)}
                      </Badge>
                    </div>
                    {isCanceled ? (
                      <Badge
                        variant="outline"
                        className="text-[10px] shrink-0 border-red-500/50 text-red-300 bg-red-500/10"
                      >
                        已取消
                      </Badge>
                    ) : (
                      m.status !== "pending" && (
                        <Badge
                          variant={
                            m.status === "live" ? "destructive" : "secondary"
                          }
                          className="text-[10px] shrink-0"
                        >
                          {statusLabel(m.status)}
                        </Badge>
                      )
                    )}
                    {editable && m.status === "pending" && (
                      <CancelMatchButton matchId={m.id} label={matchLabel(m)} />
                    )}
                    {editable && isCanceled && (
                      <RestoreMatchButton matchId={m.id} label={matchLabel(m)} />
                    )}
                  </div>
                  {/* Team names get their own line: names are admin- or
                      player-chosen on match day (up to 60 chars) and sharing
                      a line with the court / phase / status chrome left them
                      ~150px on a 375pt phone, i.e. truncated to nothing.
                      pl-14 (w-12 court column + gap-2) indents this and the
                      referee line to start under the phase badge. */}
                  {editable && m.stage === "knockout" && m.status === "pending" ? (
                    // A match still to play can have either side assigned by
                    // hand (e.g. a semi was canceled after a withdrawal).
                    <div className="text-sm pl-14 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <KnockoutTeamPicker match={m} side="a" slotMatches={slotMatches} teams={teams} />
                      <span className="text-muted-foreground">vs</span>
                      <KnockoutTeamPicker match={m} side="b" slotMatches={slotMatches} teams={teams} />
                    </div>
                  ) : (
                    <p
                      className={`text-sm break-words pl-14 ${
                        isCanceled ? "line-through text-muted-foreground" : ""
                      }`}
                    >
                      {teamOrSource(m.team_a_id, m.team_a_from, teams)}{" "}
                      <span className="text-muted-foreground">vs</span>{" "}
                      {teamOrSource(m.team_b_id, m.team_b_from, teams)}
                    </p>
                  )}
                  <div className="text-[11px] text-muted-foreground pl-14 flex items-center gap-2">
                    <span>裁判：</span>
                    {editable ? (
                      <RefereePicker match={m} slotMatches={slotMatches} teams={teams} />
                    ) : (
                      // Players see the referee or where it comes from; the
                      // 需要手動指派 flag is the admin's.
                      <span>🦓 {refereeLabel(m, teams)}</span>
                    )}
                  </div>
                </div>
                );
              })}
          </div>
        </div>
      ))}
    </div>
  );
}
