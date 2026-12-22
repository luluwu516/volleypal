import type { Registration, Team } from "@/lib/db/types";
import { teamSizeIssue } from "@/lib/forms/teamForm";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * Team mode (D7): the teams captains registered, read-only. Confirmation,
 * roster edits and the waiver count per team come with the team review UI;
 * until then this shows what the form brought in, with a roster outside the
 * size bounds in amber.
 */
export function TeamModeRoster({
  teams,
  registrations,
  members,
  minTeamSize,
  maxTeamSize,
}: {
  teams: Team[];
  registrations: Registration[];
  members: { team_id: string; registration_id: string }[];
  minTeamSize: number;
  maxTeamSize: number;
}) {
  const regById = new Map(registrations.map((r) => [r.id, r]));
  if (teams.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        還沒有隊伍。隊長送出隊伍報名表後會出現在這裡。
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {teams.map((t) => {
        const roster = members
          .filter((m) => m.team_id === t.id)
          .map((m) => regById.get(m.registration_id))
          .filter((r): r is Registration => Boolean(r))
          .sort((a, b) =>
            a.id === t.captain_registration_id ? -1 : b.id === t.captain_registration_id ? 1 : 0,
          );
        const sizeIssue = teamSizeIssue(roster.length, minTeamSize, maxTeamSize);
        const foreign = roster.filter((r) => !r.is_taiwanese).length;
        return (
          <Card key={t.id} className="gap-2 py-3">
            <CardHeader className="pb-0">
              <CardTitle className="text-base flex items-center justify-between gap-2">
                <span className="truncate">{t.name}</span>
                <span
                  className={`text-xs font-normal tabular-nums shrink-0 ${sizeIssue ? "text-amber-400" : "text-muted-foreground"}`}
                >
                  {roster.length} 人{foreign > 0 && ` · 非台灣 ${foreign}`}
                  {t.confirmed_at && " · 已確認"}
                </span>
              </CardTitle>
              {sizeIssue && <p className="text-xs text-amber-400">{sizeIssue}</p>}
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col">
                {roster.map((r) => (
                  <li
                    key={r.id}
                    className="flex items-center gap-2 text-sm border-t border-border/40 first:border-t-0 py-1.5 min-w-0"
                  >
                    <span className="font-medium truncate">{r.name}</span>
                    {r.id === t.captain_registration_id && (
                      <span className="shrink-0 rounded bg-orange-500/20 px-1 text-[10px] text-orange-200">
                        隊長
                      </span>
                    )}
                    {!r.is_taiwanese && (
                      <span className="shrink-0 rounded bg-sky-500/20 px-1 text-[10px] text-sky-200">
                        非台灣
                      </span>
                    )}
                    <span className="ml-auto truncate text-xs text-muted-foreground">{r.email}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
