"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { formatInTimeZone } from "date-fns-tz";
import type { Admin } from "@/lib/db/types";
import { Button } from "@/components/ui/button";
import { PinConfirmDialog } from "@/components/admin/PinConfirmDialog";

const TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";

/**
 * Active admins with a 停用 button each, disabled ones collapsed below. The
 * self / last-admin rules are enforced by the server; the buttons just don't
 * offer what would be refused.
 */
export function AdminList({
  admins,
  selfId,
  disabled,
}: {
  admins: Admin[];
  selfId: string;
  disabled: boolean;
}) {
  const active = admins.filter((a) => a.disabled_at === null);
  const inactive = admins.filter((a) => a.disabled_at !== null);
  const lastOne = active.length <= 1;

  return (
    <section className="flex flex-col gap-2">
      <ul className="flex flex-col divide-y divide-border/40 rounded-lg border border-border/40">
        {active.map((a) => (
          <AdminRow
            key={a.id}
            admin={a}
            isSelf={a.id === selfId}
            canDisable={!disabled && a.id !== selfId && !lastOne}
          />
        ))}
      </ul>
      {inactive.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            已停用 {inactive.length} 位
          </summary>
          <ul className="mt-1.5 flex flex-col divide-y divide-border/40 rounded-lg border border-border/40">
            {inactive.map((a) => (
              <li key={a.id} className="flex items-center justify-between px-3 py-2">
                <span className="text-muted-foreground">{a.name}</span>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {formatInTimeZone(new Date(a.disabled_at!), TZ, "yyyy/MM/dd")} 停用
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function AdminRow({
  admin,
  isSelf,
  canDisable,
}: {
  admin: Admin;
  isSelf: boolean;
  canDisable: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [, startTransition] = useTransition();

  async function disable(pin: string) {
    const res = await fetch(`/api/admin/admins/${admin.id}/disable`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(j.error ?? `HTTP ${res.status}`);
    }
    toast.success(`已停用 ${admin.name}`);
    setConfirming(false);
    startTransition(() => router.refresh());
  }

  return (
    <li className="flex items-center gap-2 px-3 py-2.5 text-sm">
      <span className="flex-1 min-w-0 truncate font-medium">
        {admin.name}
        {isSelf && (
          <span className="ml-1.5 text-xs font-normal text-muted-foreground">（你）</span>
        )}
      </span>
      {!isSelf && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setConfirming(true)}
          disabled={!canDisable}
          className="text-red-400 hover:text-red-300 hover:bg-red-500/10"
        >
          停用
        </Button>
      )}
      <PinConfirmDialog
        open={confirming}
        title={`停用 ${admin.name}？`}
        description="停用後對方立刻無法登入，已登入的手機也會失效。過去的紀錄（誰確認了報名、誰改了比分）會保留。後台無法重新啟用，需要時請重新新增。輸入你的 PIN 以確認。"
        confirmLabel="確認停用"
        busyLabel="停用中…"
        onClose={() => setConfirming(false)}
        onConfirm={disable}
      />
    </li>
  );
}
