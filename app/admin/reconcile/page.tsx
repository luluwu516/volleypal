import Link from "next/link";
import { getCurrentTournament } from "@/lib/db/repository";
import { requireAdminPage } from "@/lib/auth/getSession";
import { LockedBanner } from "@/components/LockedBanner";
import { EmptyState } from "@/components/EmptyState";
import { formLabel, formTypeFor } from "@/lib/reconcileRun";
import { ReconcilePanel } from "./_components/ReconcilePanel";
import { ManualSubmission } from "./_components/ManualSubmission";

export const dynamic = "force-dynamic";

/**
 * 對帳與補件 (D9). Reconciliation asks "who did the form triggers miss?" by
 * comparing the response sheets with form_submissions; manual add takes one
 * pasted sheet row in when the trigger or the sheet share is broken. Both
 * feed the webhook's own store-then-process path (D21).
 */
export default async function ReconcilePage() {
  const tournament = await getCurrentTournament();
  const sess = await requireAdminPage();
  if (!tournament) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-bold">對帳與補件</h1>
        <EmptyState glyph="🗂" title="尚未建立賽事" body="請先完成賽事設定。" cta={{ href: "/admin", label: "回管理首頁" }} />
      </div>
    );
  }
  const locked = Boolean(sess.locked);
  const regLabel = formLabel(formTypeFor("registration", tournament.registration_mode));
  return (
    <div className="flex flex-col gap-5">
      {locked && <LockedBanner />}
      <header>
        <h1 className="text-xl font-bold">對帳與補件</h1>
        <p className="text-xs text-muted-foreground">
          有人說「填了表但系統裡沒有」時，先在這裡對帳。
          <Link href="/admin/settings" className="ml-1 underline underline-offset-2">
            試算表設定
          </Link>
        </p>
      </header>
      <ReconcilePanel disabled={locked} />
      <ManualSubmission regLabel={regLabel} disabled={locked} />
    </div>
  );
}
