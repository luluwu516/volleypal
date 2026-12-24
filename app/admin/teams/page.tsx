import Link from "next/link";
import { strategyLabel } from "@/lib/classifiers";
import {
  getCurrentTournament,
  hasStartedMatches,
  listTeams,
  listRegistrations,
} from "@/lib/db/repository";
import { TEAMS_STARTED_MESSAGE } from "@/lib/replaceTeams";
import { GenerateTeamsButton } from "./_components/GenerateTeamsButton";
import { CancelTeamsButton } from "./_components/CancelTeamsButton";
import { PublishTimePicker } from "./_components/PublishTimePicker";
import { ActiveRosterHeader } from "./_components/ActiveRosterHeader";
import { RegistrationTabs } from "./_components/RegistrationTabs";
import { PendingWaiverList } from "./_components/PendingWaiverList";
import { TeamsBoard } from "./_components/TeamsBoard";
import { UnassignedPlayers } from "./_components/UnassignedPlayers";
import { SkillStoreProvider } from "./_components/SkillStore";
import { clampTeamCount } from "@/lib/tournamentFormat";
import { EmptyState } from "@/components/EmptyState";
import { supabaseAdmin } from "@/lib/supabase/server";
import { requireAdminPage } from "@/lib/auth/getSession";
import { SubmissionReviewList } from "./_components/SubmissionReviewList";
import { TeamReviewBoard } from "./_components/TeamReviewBoard";
import { stuckCutoff } from "@/lib/forms/review";
import { WaiverStoreProvider } from "./_components/WaiverStore";
import { splitUnmatched } from "@/lib/waivers";
import type { FormSubmission, Waiver } from "@/lib/db/types";

export const dynamic = "force-dynamic";

export default async function TeamsPage() {
  // Let DB errors bubble to error.tsx (with retry). null → not-yet-created,
  // show the shared empty state with a nudge toward settings.
  const tournament = await getCurrentTournament();
  // Locked (referee mode) never gets here: requireAdminPage() sends it to
  // /admin/score, so nothing below needs a locked state.
  await requireAdminPage();
  if (!tournament) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-bold">分隊</h1>
        <EmptyState
          glyph="🗂"
          title="尚未建立賽事"
          body="請先到管理首頁完成賽事設定,再回來這裡分隊。"
          cta={{ href: "/admin", label: "回管理首頁" }}
        />
      </div>
    );
  }

  const db = supabaseAdmin();
  const [teams, registrations, waiversRes, adminsRes, reviewRes] = await Promise.all([
    listTeams(tournament.id),
    listRegistrations(tournament.id),
    // All of them: matched ones give each player their waiver status (D10),
    // unmatched ones fill the 未配對 list.
    db.from("waivers").select("*").eq("tournament_id", tournament.id),
    // Names for "matched by …" in the waiver details. Disabled admins too:
    // they still did the matching.
    db.from("admins").select("id, name"),
    // Review items (D21): needs_review and ignored, plus 'received' rows old
    // enough that their processing must have died.
    db
      .from("form_submissions")
      .select("*")
      .eq("tournament_id", tournament.id)
      .or(
        // The timestamp is quoted: PostgREST treats `.` and `:` in an
        // unquoted filter value as syntax.
        `status.in.(needs_review,ignored),and(status.eq.received,received_at.lt."${stuckCutoff()}")`,
      )
      .order("received_at", { ascending: true }),
  ]);
  if (reviewRes.error) throw reviewRes.error;
  if (waiversRes.error) throw waiversRes.error;
  if (adminsRes.error) throw adminsRes.error;
  const waivers = (waiversRes.data ?? []) as Waiver[];
  const unmatchedWaivers = splitUnmatched(waivers);
  const adminNames = Object.fromEntries(
    (adminsRes.data ?? []).map((a) => [a.id as string, a.name as string]),
  );
  const reviewItems = (reviewRes.data ?? []) as FormSubmission[];
  const reviewOpen = reviewItems.filter((s) => s.status !== "ignored");
  const reviewIgnored = reviewItems.filter((s) => s.status === "ignored");

  const { data: members } = await db
    .from("team_members")
    .select("team_id, registration_id")
    .in(
      "team_id",
      teams.map((t) => t.id),
    );

  // Team mode (D6, D7): teams come from captains' forms and are reviewed as
  // teams. None of the individual flow applies — no skill ratings, no 一鍵分隊,
  // no board — and the API refuses those actions too (refuseInTeamMode).
  if (tournament.registration_mode === "team") {
    const teamNameById = new Map(teams.map((t) => [t.id, t.name]));
    const teamNameOf = Object.fromEntries(
      (members ?? []).map((m) => [m.registration_id, teamNameById.get(m.team_id) ?? ""]),
    );
    return (
      <div className="flex flex-col gap-4">
        <header>
          <h1 className="text-xl font-bold">隊伍審核</h1>
          <p className="text-xs text-muted-foreground">
            隊伍報名 · {teams.length} 隊 · 每隊 {tournament.min_team_size}–
            {tournament.max_team_size} 人 ·{" "}
            <Link href="/admin/reconcile" className="underline underline-offset-2">
              對帳與補件
            </Link>
          </p>
        </header>
        <PublishTimePicker
          tournamentId={tournament.id}
          initialIso={tournament.teams_public_at}
          matchDayDate={tournament.match_day_date}
        />
        <WaiverStoreProvider waivers={waivers} adminNames={adminNames}>
          <SubmissionReviewList open={reviewOpen} ignored={reviewIgnored} />
          <PendingWaiverList
            open={unmatchedWaivers.open}
            archived={unmatchedWaivers.archived}
            registrations={registrations}
            teamNameOf={teamNameOf}
          />
          <TeamReviewBoard
            teams={teams}
            registrations={registrations}
            members={members ?? []}
            settings={{
              min: tournament.min_team_size,
              max: tournament.max_team_size,
              scope: tournament.non_taiwanese_scope,
              maxForeign: tournament.max_non_taiwanese,
            }}
            numGroups={tournament.num_groups}
          />
        </WaiverStoreProvider>
      </div>
    );
  }

  const numTeams = clampTeamCount(tournament.num_teams, tournament.num_groups);
  const activeCount = registrations.filter((r) => r.is_active).length;
  const canGenerate = activeCount >= numTeams;
  // Rebuilding or removing teams would delete the scores with the schedule;
  // the routes refuse too.
  const started = await hasStartedMatches(tournament.id);
  // Confirmed players with no seat. Produced by the replacement flow: 退回候補
  // frees a seat, and the waitlisted player confirmed into it arrives with no
  // team of their own. Nothing else on the page would show them.
  const assignedIds = new Set((members ?? []).map((m) => m.registration_id));
  const unassigned = registrations.filter(
    (r) => r.is_active && !assignedIds.has(r.id),
  );
  const strategyName = strategyLabel(tournament.grouping_strategy);

  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-xl font-bold">分隊</h1>
        <p className="text-xs text-muted-foreground">
          已確認 {activeCount} · 隊伍 {teams.length} · 策略 {strategyName} ·
          設定 {numTeams} 隊 ·{" "}
          <Link href="/admin/reconcile" className="underline underline-offset-2">
            對帳與補件
          </Link>
        </p>
      </header>

      <PublishTimePicker
        tournamentId={tournament.id}
        initialIso={tournament.teams_public_at}
        matchDayDate={tournament.match_day_date}
      />

      <ActiveRosterHeader
        tournament={tournament}
        registrations={registrations}
      />

      {/* Ratings are edited in the roster but read back as team averages in
          the board, so the two need somewhere shared to put an edit. Renders
          no DOM of its own — the sections below stay direct flex children. */}
      <WaiverStoreProvider waivers={waivers} adminNames={adminNames}>
        <SkillStoreProvider registrations={registrations}>
          {/* Teams board sits above the roster: once teams exist it's the thing
              admin came here to look at, while the roster (64+ rows) becomes
              reference data. Before generation the board isn't rendered at all,
              so the roster naturally stays at the top during the confirm phase. */}
          {teams.length > 0 && (
            <section>
              <h2 className="text-xs font-semibold mb-2 text-muted-foreground uppercase tracking-wider">
                目前分隊
              </h2>
              <TeamsBoard
                // Remount when the underlying team set changes so the internal
                // assignment state re-initialises after 一鍵分隊 / import.
                // Otherwise it holds stale team_id → registration_id mappings
                // and every card shows empty until a hard refresh.
                //
                // The member count is in the key for the same reason: seating an
                // unassigned player or freeing a seat with 退回候補 changes who
                // belongs to a team without changing which teams exist, and the
                // board would otherwise keep rendering the membership it booted
                // with. A move between teams leaves the count alone, so manual
                // drag state survives the refresh that follows it.
                key={`${teams.map((t) => t.id).join(",")}:${(members ?? []).length}`}
                teams={teams}
                registrations={registrations}
                initialMembers={members ?? []}
                strategy={tournament.grouping_strategy}
                foreignCap={
                  tournament.non_taiwanese_scope === "team"
                    ? tournament.max_non_taiwanese
                    : null
                }
              />
            </section>
          )}

          <UnassignedPlayers
            players={unassigned}
            teams={teams}
            members={members ?? []}
          />

          <SubmissionReviewList open={reviewOpen} ignored={reviewIgnored} />

          <PendingWaiverList
            open={unmatchedWaivers.open}
            archived={unmatchedWaivers.archived}
            registrations={registrations}
          />

          <RegistrationTabs registrations={registrations} />
        </SkillStoreProvider>
      </WaiverStoreProvider>

      {/* Sticks above BottomNav (≈4rem tall) plus the notched-phone safe
          area, so the button never gets hidden behind the nav on iPhones
          with a home indicator. */}
      <section className="flex flex-col gap-2 sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] bg-background/80 backdrop-blur-sm py-2 -mx-4 px-4 border-t border-border/30">
        <GenerateTeamsButton
          tournamentId={tournament.id}
          existingCount={teams.length}
          strategy={tournament.grouping_strategy}
          teamCount={numTeams}
          teamsPublicAt={tournament.teams_public_at}
          disabled={!canGenerate || started}
        />
        {started && (
          <p className="text-xs text-muted-foreground text-center">
            {TEAMS_STARTED_MESSAGE}
          </p>
        )}
        {!started && !canGenerate && (
          <p className="text-xs text-amber-400 text-center">
            ⚠ 需 ≥ {numTeams} 位已確認球員才能分隊（目前 {activeCount}）
          </p>
        )}
        {teams.length > 0 && (
          <CancelTeamsButton
            tournamentId={tournament.id}
            teamCount={teams.length}
            disabled={started}
          />
        )}
      </section>
    </div>
  );
}
