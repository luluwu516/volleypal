import {
  getCurrentTournament,
  listMatches,
  listMatchSets,
  listTeams,
} from "@/lib/db/repository";
import { tiesToDecide } from "@/lib/ranking-helpers";
import { tieOrdersOf } from "@/lib/tieOrders";
import { TieDecisions } from "./_components/TieDecisions";
import { GenerateScheduleForm } from "./_components/GenerateScheduleForm";
import { ScheduleList } from "@/components/admin/ScheduleList";
import { EmptyState } from "@/components/EmptyState";
import { requireAdminPage } from "@/lib/auth/getSession";
import { formatOfTournament } from "@/lib/tournamentFormat";
import { describeFormat } from "@/lib/matchLabels";
import { scheduleTeamCountIssue } from "@/lib/teamReview";

export const dynamic = "force-dynamic";

export default async function SchedulerPage() {
  const tournament = await getCurrentTournament();
  await requireAdminPage();
  if (!tournament) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-bold">賽程</h1>
        <EmptyState
          glyph="🗂"
          title="尚未建立賽事"
          body="請先到管理首頁完成賽事設定,再回來這裡排程。"
          cta={{ href: "/admin", label: "回管理首頁" }}
        />
      </div>
    );
  }
  const [matches, teams] = await Promise.all([
    listMatches(tournament.id),
    listTeams(tournament.id),
  ]);
  const sets = await listMatchSets(matches.map((m) => m.id));
  const ties = tiesToDecide(matches, sets, tieOrdersOf(tournament));
  // Team mode (D7): only confirmed teams are scheduled, and the format
  // follows their count (the settings' team count is just an estimate there).
  const teamMode = tournament.registration_mode === "team";
  const confirmedCount = teams.filter((t) => t.confirmed_at !== null).length;
  const countIssue = teamMode ? scheduleTeamCountIssue(confirmedCount, tournament.num_groups) : null;
  // Team mode: only confirmed teams are scheduled, so only they are offered
  // when assigning a referee or a knockout team. Every scheduled team is
  // confirmed (confirmation can't be withdrawn once a team is scheduled), so
  // the names on the list are unaffected.
  const scheduleTeams = teamMode ? teams.filter((t) => t.confirmed_at !== null) : teams;
  const startedCount = matches.filter((m) => m.status === "live" || m.status === "finished").length;
  const format =
    teamMode && countIssue
      ? null
      : formatOfTournament(teamMode ? { ...tournament, num_teams: confirmedCount } : tournament);
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-bold">賽程</h1>
      {countIssue ? (
        <p className="text-xs text-amber-400">
          {countIssue}。隊伍報名只排已確認付款的隊伍。
        </p>
      ) : format ? (
        <>
          <p className="text-xs text-muted-foreground">
            現有 {matches.length} 場比賽 ·{" "}
            {teamMode
              ? `已確認 ${confirmedCount} 隊（共 ${teams.length} 隊報名，未確認的不排入）`
              : `${teams.length} 個隊伍 · 設定為 ${format.numTeams} 隊`}
            {" "}共 {format.totalMatches} 場
          </p>
          <p className="text-[11px] text-muted-foreground -mt-2">
            {describeFormat(format)}
          </p>
        </>
      ) : (
        <p className="text-xs text-amber-400">
          賽事設定的隊伍數、分組數或分級選項無法組成賽制，請先到賽事設定修正。
        </p>
      )}
      <TieDecisions
        ties={ties}
        teamNames={Object.fromEntries(teams.map((t) => [t.id, t.name]))}
        // TieDecisions is reviewed separately; requireAdminPage() already
        // keeps locked (referee mode) sessions off this page.
        disabled={false}
      />
      <GenerateScheduleForm
        tournamentId={tournament.id}
        defaultCourts={tournament.num_courts}
        defaultDuration={tournament.match_duration_min}
        existingCount={matches.length}
        startedCount={startedCount}
        teamCount={teamMode ? confirmedCount : teams.length}
        numTeams={format?.numTeams ?? null}
        blockedReason={countIssue}
        matchDayDate={tournament.match_day_date}
        dayStartsAt={tournament.day_starts_at}
      />

      <section className="mt-2">
        <h2 className="text-sm font-semibold mb-2">已排定賽程</h2>
        <ScheduleList matches={matches} teams={scheduleTeams} editable />
      </section>
    </div>
  );
}
