import {
  getCurrentTournament,
  getLogoSrc,
  hasRegistrationsOrTeams,
  listRegistrations,
} from "@/lib/db/repository";
import { missingDataCounts } from "@/lib/classifiers";
import { registrationModeLocked } from "@/lib/registrationMode";
import { TournamentSettingsForm } from "../_components/TournamentSettingsForm";
import { LockedBanner } from "@/components/LockedBanner";
import { EmptyState } from "@/components/EmptyState";
import { requireAdminPage } from "@/lib/auth/getSession";
import { ExportButton } from "./_components/ExportButton";
import { CsvExportButtons } from "./_components/CsvExportButtons";
import { ImportButton } from "./_components/ImportButton";
import { SeasonDatesForm } from "./_components/SeasonDatesForm";
import { BrandingForm } from "./_components/BrandingForm";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const tournament = await getCurrentTournament();
  const sess = await requireAdminPage();
  const locked = Boolean(sess.locked);
  const logoSrc = tournament ? await getLogoSrc(tournament.id) : null;
  const registrations = tournament ? await listRegistrations(tournament.id) : [];
  const active = registrations.filter((r) => r.is_active);
  // The teams count is only needed when no registration already locks it.
  const modeLock = tournament
    ? registrationModeLocked(
        tournament.registration_opens_at,
        registrations.length > 0 || (await hasRegistrationsOrTeams(tournament.id)),
      )
    : null;
  return (
    <div className="flex flex-col gap-4">
      {locked && <LockedBanner />}
      <h1 className="text-xl font-bold">賽事設定</h1>
      {/* Outside the tournament check: managing admins doesn't need one. */}
      <Link
        href="/admin/admins"
        className="flex items-center justify-between rounded-lg border border-border/40 px-3 py-2.5 text-sm hover:bg-white/5"
      >
        <span>管理員與 PIN</span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </Link>
      {tournament ? (
        <>
          <SeasonDatesForm
            // Remount when the stored dates change (saved, or cleared by a
            // new season) so the inputs show the new values.
            key={`${tournament.year}|${tournament.registration_opens_at}|${tournament.registration_closes_at}|${tournament.match_day_date}`}
            tournamentId={tournament.id}
            year={tournament.year}
            opensAt={tournament.registration_opens_at}
            closesAt={tournament.registration_closes_at}
            matchDay={tournament.match_day_date}
            disabled={locked}
          />
          <BrandingForm
            tournamentId={tournament.id}
            themeColor={tournament.theme_color}
            logoSrc={logoSrc}
            disabled={locked}
          />
          <TournamentSettingsForm
            tournament={tournament}
            missingCounts={missingDataCounts(active)}
            activeCount={active.length}
            modeLock={modeLock}
            disabled={locked}
          />
          <section className="mt-2">
            <h2 className="text-xs font-semibold mb-2 text-muted-foreground uppercase tracking-wider">
              資料備份
            </h2>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-2">
                <ExportButton />
                {!locked && <ImportButton />}
                <Link
                  href="/admin/archive"
                  className="flex items-center justify-between rounded-lg border border-border/40 px-3 py-2.5 text-sm hover:bg-white/5"
                >
                  <span>歷屆紀錄（打開以前的備份檔，唯讀）</span>
                  <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                </Link>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground mb-1.5 uppercase tracking-wider">
                  CSV 分項匯出（紙本備案）
                </p>
                <CsvExportButtons />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground mt-1.5">
              JSON 是完整備份,可以配合「匯入」還原,含 Google 表單原始欄位
              (email、電話、緊急聯絡人等),請放在安全的地方。CSV 是各表獨立
              檔案,適合列印或用 Excel 開。匯入會覆蓋目前賽事,需再次輸入
              PIN 確認。
            </p>
          </section>
          {!locked && (
            <section className="mt-2">
              <h2 className="text-xs font-semibold mb-2 text-muted-foreground uppercase tracking-wider">
                新一屆
              </h2>
              <Link
                href="/admin/new-season"
                className="flex items-center justify-between rounded-lg border border-red-500/40 px-3 py-2.5 text-sm text-red-300 hover:bg-red-500/10"
              >
                <span>開始新一屆（清空報名、隊伍、賽程）</span>
                <ChevronRight className="size-4" aria-hidden />
              </Link>
            </section>
          )}
        </>
      ) : (
        <EmptyState
          glyph="🗂"
          title="尚未建立賽事"
          body="請到 Supabase Table Editor 建立一筆 tournaments 資料，或從備份 JSON 匯入。"
        />
      )}
    </div>
  );
}
