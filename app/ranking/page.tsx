import {
  getCurrentTournament,
  listMatches,
  listMatchSets,
  listTeams,
} from "@/lib/db/repository";
import { groupTeamIds, standingsForGroup } from "@/lib/ranking-helpers";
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

  // One tab per group the schedule actually has (2 or 4, D11), with the
  // group's teams inferred from its matches.
  const groups = Object.entries(groupTeamIds(matches)).map(([label, ids]) => ({
    label,
    standings: standingsForGroup(matches, sets, label, ids),
    matches: matches.filter((m) => m.stage === "group" && m.group_label === label),
  }));

  return (
    <div className="flex flex-col gap-4">
      <Tabs defaultValue="schedule">
        <TabsList className="w-full">
          <TabsTrigger value="schedule" className="flex-1">
            賽程
          </TabsTrigger>
          {groups.map((g) => (
            <TabsTrigger key={g.label} value={`group-${g.label}`} className="flex-1">
              {g.label} 組
            </TabsTrigger>
          ))}
          <TabsTrigger value="ko" className="flex-1">
            淘汰賽
          </TabsTrigger>
        </TabsList>
        <TabsContent value="schedule" className="mt-4">
          <ScheduleList matches={matches} teams={teams} />
        </TabsContent>
        {groups.map((g) => (
          <TabsContent key={g.label} value={`group-${g.label}`} className="mt-4 flex flex-col gap-4">
            <GroupStandings standings={g.standings} teams={teams} />
            <section>
              <h2 className="text-xs uppercase tracking-wider text-muted-foreground mb-2">
                對戰矩陣
              </h2>
              <RoundRobinMatrix
                matches={g.matches}
                matchSets={sets}
                teams={teams}
                groupTeamIds={g.standings.map((s) => s.teamId)}
              />
            </section>
          </TabsContent>
        ))}
        <TabsContent value="ko" className="mt-4">
          <Bracket matches={matches} teams={teams} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
