import Link from "next/link";
import { requireAdminPage } from "@/lib/auth/getSession";
import { ArchiveViewer } from "./_components/ArchiveViewer";

export const dynamic = "force-dynamic";

/**
 * 歷屆紀錄 (D5): open a past season's backup and read it. Everything happens
 * in the browser — the file is never uploaded and nothing is written — so
 * this works on any deployment whatever its current tournament is.
 */
export default async function ArchivePage() {
  await requireAdminPage();
  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-xl font-bold">歷屆紀錄</h1>
        <p className="text-xs text-muted-foreground">
          打開以前用「下載賽事資料」存下的備份檔，查看當年的隊伍、預賽和淘汰賽。檔案只在這台裝置上讀取，不會上傳，也不會改動目前的賽事；電話、email、生日不會顯示。
          <Link href="/admin/settings" className="ml-1 underline underline-offset-2">
            資料備份
          </Link>
        </p>
      </header>
      <ArchiveViewer />
    </div>
  );
}
