import {
  getCurrentTournament,
  listAnnouncements,
} from "@/lib/db/repository";
import { AnnounceForm } from "./_components/AnnounceForm";
import { AnnouncementList } from "./_components/AnnouncementList";
import { EmptyState } from "@/components/EmptyState";
import { requireAdminPage } from "@/lib/auth/getSession";

export const dynamic = "force-dynamic";

export default async function AnnouncePage() {
  const tournament = await getCurrentTournament();
  await requireAdminPage();
  if (!tournament) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-bold">廣播</h1>
        <EmptyState
          glyph="🗂"
          title="尚未建立賽事"
          body="還沒有賽事資料，請聯絡開發者建立。"
        />
      </div>
    );
  }
  const announcements = await listAnnouncements();
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-bold">廣播</h1>
      <AnnounceForm tournamentId={tournament.id} />
      <AnnouncementList announcements={announcements} />
    </div>
  );
}
