import Link from "next/link";
import { requireAdminPage } from "@/lib/auth/getSession";
import { supabaseAdmin } from "@/lib/supabase/server";
import { LockedBanner } from "@/components/LockedBanner";
import type { Admin } from "@/lib/db/types";
import { AdminList } from "./_components/AdminList";
import { AddAdminForm } from "./_components/AddAdminForm";
import { ChangePinForm } from "./_components/ChangePinForm";

export const dynamic = "force-dynamic";

/**
 * Admin management (D18): who can log in, adding someone, disabling someone,
 * and changing your own PIN. No roles — every admin sees and can do all of
 * this, which is the same trust v1 already placed in anyone holding a PIN.
 */
export default async function AdminsPage() {
  const sess = await requireAdminPage();
  const locked = Boolean(sess.locked);
  const { data, error } = await supabaseAdmin()
    .from("admins")
    .select("id, name, disabled_at, created_at")
    .order("created_at", { ascending: true });
  if (error) throw error;
  const admins = (data ?? []) as Admin[];

  return (
    <div className="flex flex-col gap-5">
      {locked && <LockedBanner />}
      <header>
        <Link href="/admin/settings" className="text-xs text-muted-foreground">
          ← 賽事設定
        </Link>
        <h1 className="text-xl font-bold">管理員</h1>
        <p className="text-xs text-muted-foreground">
          每位管理員的權限都相同。登入只輸入 PIN，所以每個人的 PIN 都不能重複。
        </p>
      </header>

      <AdminList admins={admins} selfId={sess.adminId} disabled={locked} />

      <section className="flex flex-col gap-2">
        <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          新增管理員
        </h2>
        <AddAdminForm disabled={locked} />
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
          修改我的 PIN
        </h2>
        <ChangePinForm disabled={locked} />
      </section>
    </div>
  );
}
