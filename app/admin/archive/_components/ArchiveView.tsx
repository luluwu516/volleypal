"use client";

import type { Archive, ArchiveMember } from "@/lib/archive/load";
import { displayName } from "@/lib/format/name";
import { fmtDateTime } from "@/lib/formatTime";
import {
  finalPlacements,
  formatOfSchedule,
  groupTeamIds,
  standingsForGroup,
} from "@/lib/ranking-helpers";
import { rankDestinations } from "@/lib/matchLabels";
import { GroupStandings } from "@/components/ranking/GroupStandings";
import { RoundRobinMatrix } from "@/components/ranking/RoundRobinMatrix";
import { Bracket } from "@/components/ranking/Bracket";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import Image from "next/image";
import { themeStyle } from "@/lib/theme";

const MEDAL: Record<number, string> = { 1: "🥇", 2: "🥈", 3: "🥉" };

/** Read-only view of one loaded backup: the same components as /ranking. */
export function ArchiveView({ archive, file }: { archive: Archive; file: string }) {
  const { tournament: t, teams, members, matches, sets } = archive;
  const individual = t.registration_mode === "individual";
  const teamName = (id: string) => teams.find((x) => x.id === id)?.name ?? id.slice(0, 6);

  const groups = Object.entries(groupTeamIds(matches)).map(([label, ids]) => ({
    label,
    standings: standingsForGroup(matches, sets, label, ids, archive.rank),
    matches: matches.filter((m) => m.stage === "group" && m.group_label === label),
  }));
  const format = formatOfSchedule(matches);
  const destinations = format ? rankDestinations(format) : undefined;
  const placements = finalPlacements(matches, sets, archive.rank);

  const byTeam = new Map<string, ArchiveMember[]>();
  for (const m of members) byTeam.set(m.team_id, [...(byTeam.get(m.team_id) ?? []), m]);

  return (
    // That year's theme color (D25): the same CSS variables the live site
    // sets on <html>, scoped to this view.
    <div className="flex flex-col gap-4" style={themeStyle(archive.theme) as React.CSSProperties}>
      <section className="rounded-lg border border-primary/40 p-3">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          {archive.logo && (
            // A data: URL from the file (CSP img-src allows data:), checked
            // to be PNG / JPEG / WebP by loadArchive.
            <Image
              src={archive.logo}
              alt=""
              width={32}
              height={32}
              unoptimized
              className="size-8 shrink-0 rounded object-contain"
            />
          )}
          <span className="bg-gradient-to-br from-brand-strong to-brand-to bg-clip-text text-transparent">
            {t.name}
          </span>
          <span className="text-sm font-normal text-muted-foreground">{t.year}</span>
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {[
            t.match_day_date ? `比賽日 ${t.match_day_date}` : null,
            individual ? "個人報名" : "隊伍報名",
            `${teams.length} 隊`,
            groups.length ? `${groups.length} 組` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {file} · 格式版本 {archive.formatVersion}
          {archive.exportedAt ? ` · 匯出於 ${fmtDateTime(archive.exportedAt)}` : ""}
        </p>
      </section>

      {placements.length > 0 && (
        <section className="rounded-lg border border-amber-400/30 p-3">
          <h2 className="mb-2 text-sm font-semibold">最終名次</h2>
          <ol className="flex flex-col gap-1 text-sm">
            {placements.map((p) => {
              const [from, to] = p.places;
              return (
                <li key={from} className="flex gap-2">
                  <span className="w-28 shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">
                    {MEDAL[from] ?? ""} {from === to ? `第 ${from} 名` : `並列第 ${from} 名`}
                  </span>
                  <span>{p.teamIds.map(teamName).join("、")}</span>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      <Tabs defaultValue="teams">
        <TabsList className="w-full">
          <TabsTrigger value="teams" className="flex-1">
            隊伍
          </TabsTrigger>
          <TabsTrigger value="groups" className="flex-1">
            預賽
          </TabsTrigger>
          <TabsTrigger value="ko" className="flex-1">
            淘汰賽
          </TabsTrigger>
        </TabsList>

        <TabsContent value="teams" className="mt-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {teams.map((team) => {
              const roster = (byTeam.get(team.id) ?? []).slice().sort(
                (a, b) =>
                  Number(b.is_captain) - Number(a.is_captain) ||
                  displayName(a).localeCompare(displayName(b), "zh-Hant"),
              );
              const skills = roster.map((r) => r.skill_level).filter((s): s is number => s != null);
              const avg = skills.length ? skills.reduce((a, b) => a + b, 0) / skills.length : null;
              return (
                <div key={team.id} className="overflow-hidden rounded-lg border border-border/50">
                  <div
                    className="flex items-center justify-between border-b border-border/40 px-3 py-2"
                    style={{
                      background: team.color ? `${team.color}22` : undefined,
                      borderLeft: team.color ? `3px solid ${team.color}` : undefined,
                    }}
                  >
                    <span className="text-sm font-semibold">{team.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {roster.length} 人{individual && avg != null ? ` · 平均 ${avg.toFixed(1)}` : ""}
                    </span>
                  </div>
                  <ul className="divide-y divide-border/30">
                    {roster.length === 0 ? (
                      <li className="px-3 py-2 text-xs text-muted-foreground">沒有成員資料</li>
                    ) : (
                      roster.map((r) => (
                        <li key={r.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                          <span className="w-4 text-center" title={r.position ?? ""}>
                            {r.position === "setter" ? "🙌🏻" : ""}
                          </span>
                          <span className="flex-1 truncate">{displayName(r)}</span>
                          {r.is_captain && !individual && (
                            <span className="rounded border border-border/60 px-1 text-[10px] text-muted-foreground">
                              隊長
                            </span>
                          )}
                          {individual && (
                            <span className="w-6 text-right text-xs tabular-nums text-muted-foreground">
                              {r.skill_level ?? "—"}
                            </span>
                          )}
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              );
            })}
          </div>
        </TabsContent>

        <TabsContent value="groups" className="mt-4 flex flex-col gap-6">
          {groups.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">這份備份沒有賽程。</p>
          )}
          {groups.length > 2 && (
            <nav className="flex gap-2" aria-label="跳到分組">
              {groups.map((g) => (
                <a
                  key={g.label}
                  href={`#archive-group-${g.label}`}
                  className="flex-1 rounded-full border border-border/60 py-1.5 text-center text-sm"
                >
                  {g.label} 組
                </a>
              ))}
            </nav>
          )}
          {groups.map((g) => (
            <section key={g.label} id={`archive-group-${g.label}`} className="flex scroll-mt-4 flex-col gap-3">
              <h2 className="text-sm font-semibold">{g.label} 組</h2>
              <GroupStandings standings={g.standings} teams={teams} destinations={destinations} rule={archive.rank.rule} />
              <div>
                <h3 className="mb-2 text-xs uppercase tracking-wider text-muted-foreground">對戰矩陣</h3>
                <RoundRobinMatrix
                  matches={g.matches}
                  matchSets={sets}
                  teams={teams}
                  groupTeamIds={g.standings.map((s) => s.teamId)}
                />
              </div>
            </section>
          ))}
        </TabsContent>

        <TabsContent value="ko" className="mt-4">
          <Bracket matches={matches} sets={sets} teams={teams} rank={archive.rank} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
