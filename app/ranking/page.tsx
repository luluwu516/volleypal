import {
  getCurrentTournament,
  listMatches,
  listMatchSets,
  listTeams,
} from "@/lib/db/repository";
import { formatOfSchedule, groupTeamIds, standingsForGroup } from "@/lib/ranking-helpers";
import { rankDestinations } from "@/lib/matchLabels";
import { tieOrdersOf } from "@/lib/tieOrders";
import { GroupStandings } from "@/components/ranking/GroupStandings";
import { Bracket } from "@/components/ranking/Bracket";
import { RoundRobinMatrix } from "@/components/ranking/RoundRobinMatrix";
import { ScheduleList } from "@/components/admin/ScheduleList";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const revalidate = 15;

export default async function RankingPage() {
  const tournament = await getCurrentTournament().catch(() => null);
  if (!tournament) {
    return (
      <div className="py-10 text-center text-sm text-muted-foreground">
        尚未建立賽事
      </div>
    );
  }
  const [teams, matches] = await Promise.all([
    listTeams(tournament.id),
    listMatches(tournament.id),
  ]);
  const sets = await listMatchSets(matches.map((m) => m.id));

  // Groups the schedule actually has (2 or 4, D11), with each group's teams
  // inferred from its matches.
  const rank = { tieOrders: tieOrdersOf(tournament) };
  const groups = Object.entries(groupTeamIds(matches)).map(([label, ids]) => ({
    label,
    standings: standingsForGroup(matches, sets, label, ids, rank),
    matches: matches.filter((m) => m.stage === "group" && m.group_label === label),
  }));

  const format = formatOfSchedule(matches);
  const destinations = format ? rankDestinations(format) : undefined;

  // Three tabs whatever the group count: one tab per group was six tabs with
  // 4 groups, too narrow to tap on a phone. Groups stack under 預賽 instead,
  // with jump chips when there are more than two.
  return (
    <div className="flex flex-col gap-4">
      <Tabs defaultValue="schedule">
        <TabsList className="w-full">
          <TabsTrigger value="schedule" className="flex-1">
            賽程
          </TabsTrigger>
          <TabsTrigger value="groups" className="flex-1">
            預賽
          </TabsTrigger>
          <TabsTrigger value="ko" className="flex-1">
            淘汰賽
          </TabsTrigger>
        </TabsList>
        <TabsContent value="schedule" className="mt-4">
          <ScheduleList matches={matches} teams={teams} />
        </TabsContent>
        <TabsContent value="groups" className="mt-4 flex flex-col gap-6">
          {groups.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-6">賽程尚未產生。</p>
          )}
          {groups.length > 2 && (
            <nav className="flex gap-2" aria-label="跳到分組">
              {groups.map((g) => (
                <a
                  key={g.label}
                  href={`#group-${g.label}`}
                  className="flex-1 rounded-full border border-border/60 py-1.5 text-center text-sm"
                >
                  {g.label} 組
                </a>
              ))}
            </nav>
          )}
          {groups.map((g) => (
            <section key={g.label} id={`group-${g.label}`} className="flex flex-col gap-3 scroll-mt-4">
              <h2 className="text-sm font-semibold">{g.label} 組</h2>
              <GroupStandings standings={g.standings} teams={teams} destinations={destinations} />
              <div>
                <h3 className="text-xs uppercase tracking-wider text-muted-foreground mb-2">
                  對戰矩陣
                </h3>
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
          <Bracket matches={matches} sets={sets} teams={teams} rank={rank} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
