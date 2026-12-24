import Link from "next/link";
import { requireAdminPage } from "@/lib/auth/getSession";
import { getCurrentTournament } from "@/lib/db/repository";
import { supabaseAdmin } from "@/lib/supabase/server";
import { formatInTimeZone } from "date-fns-tz";
import { EmptyState } from "@/components/EmptyState";
import { NewSeasonWizard, type SeasonCounts } from "./_components/NewSeasonWizard";

export const dynamic = "force-dynamic";

const TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";

/**
 * Start a new season (D17). The organizer does this themselves once a year,
 * instead of the developer running a wipe script. Counts are shown next to
 * each choice so "what am I about to clear" is never a guess.
 */
export default async function NewSeasonPage() {
  const sess = await requireAdminPage();
  const tournament = await getCurrentTournament();

  const header = (
    <header>
      <Link href="/admin/settings" className="text-xs text-muted-foreground">
        ← 賽事設定
      </Link>
      <h1 className="text-xl font-bold">開始新一屆</h1>
    </header>
  );

  if (!tournament) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <EmptyState glyph="🗂" title="尚未建立賽事" body="沒有可以清空的賽事。" />
      </div>
    );
  }

  const db = supabaseAdmin();
  const count = async (table: string) => {
    const { count, error } = await db
      .from(table)
      .select("*", { count: "exact", head: true })
      .eq("tournament_id", tournament.id);
    if (error) throw error;
    return count ?? 0;
  };
  const [registrations, waivers, formSubmissions, teams, matches, announcements, admins] =
    await Promise.all([
      count("registrations"),
      count("waivers"),
      count("form_submissions"),
      count("teams"),
      count("matches"),
      count("announcements"),
      db
        .from("admins")
        .select("id", { count: "exact", head: true })
        .is("disabled_at", null)
        .neq("id", sess.adminId)
        .then(({ count, error }) => {
          if (error) throw error;
          return count ?? 0;
        }),
    ]);
  const counts: SeasonCounts = {
    registrations,
    waivers,
    formSubmissions,
    teams,
    matches,
    announcements,
    otherAdmins: admins,
  };

  return (
    <div className="flex flex-col gap-4">
      {header}
      <NewSeasonWizard
        // Remount when the season moves on (someone else finished it), so
        // the downloaded-backup gate starts over.
        key={`${tournament.year}|${tournament.name}`}
        name={tournament.name}
        year={tournament.year}
        thisYear={Number(formatInTimeZone(new Date(), TZ, "yyyy"))}
        matchDayAhead={
          tournament.match_day_date &&
          tournament.match_day_date >= formatInTimeZone(new Date(), TZ, "yyyy-MM-dd")
            ? tournament.match_day_date
            : null
        }
        counts={counts}
      />
    </div>
  );
}
