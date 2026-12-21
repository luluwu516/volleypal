import {
  getCurrentTournament,
  listMatches,
  listTeams,
} from "@/lib/db/repository";
import { GenerateScheduleForm } from "./_components/GenerateScheduleForm";
import { ScheduleList } from "@/components/admin/ScheduleList";
import { LockedBanner } from "@/components/LockedBanner";
import { EmptyState } from "@/components/EmptyState";
import { requireAdminPage } from "@/lib/auth/getSession";
import { tournamentShape, describeShape } from "@/lib/tournamentFormat";

export const dynamic = "force-dynamic";

export default async function SchedulerPage() {
  const tournament = await getCurrentTournament();
  const sess = await requireAdminPage();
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
  const locked = Boolean(sess.locked);
  const [matches, teams] = await Promise.all([
    listMatches(tournament.id),
    listTeams(tournament.id),
  ]);
  const shape = tournamentShape({
    numTeams: tournament.num_teams ?? 8,
    groupRounds: tournament.group_rounds ?? 1,
    skipThirdPlace: tournament.skip_third_place,
    skipSilverBracket: tournament.skip_silver_bracket,
    skipSilverThirdPlace: tournament.skip_silver_third_place,
  });
  return (
    <div className="flex flex-col gap-4">
      {locked && <LockedBanner />}
      <h1 className="text-xl font-bold">賽程</h1>
      <p className="text-xs text-muted-foreground">
        現有 {matches.length} 場比賽 · {teams.length} 個隊伍 · 設定為{" "}
        {shape.numTeams} 隊共 {shape.totalMatches} 場
      </p>
      <p className="text-[11px] text-muted-foreground -mt-2">
        {describeShape(shape)}
      </p>
      <GenerateScheduleForm
        tournamentId={tournament.id}
        defaultCourts={tournament.num_courts}
        defaultDuration={tournament.match_duration_min}
        existingCount={matches.length}
        teamCount={teams.length}
        shape={shape}
        disabled={locked}
      />

      <section className="mt-2">
        <h2 className="text-sm font-semibold mb-2">已排定賽程</h2>
        <ScheduleList
          matches={matches}
          teams={teams}
          editable
          disabled={locked}
        />
      </section>
    </div>
  );
}
