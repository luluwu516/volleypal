"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { TieToDecide } from "@/lib/ranking-helpers";
import { Button } from "@/components/ui/button";

/**
 * D24 step 6: teams level on every criterion. The organizer settles it on
 * site however they like and records the order here. Undecided ties first
 * (amber); decided ones stay listed so a mistake can be corrected.
 */
export function TieDecisions({
  ties,
  teamNames,
}: {
  ties: TieToDecide[];
  teamNames: Record<string, string>;
}) {
  if (ties.length === 0) return null;
  const sorted = [...ties].sort((a, b) => Number(a.decided) - Number(b.decided));
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">預賽同分</h2>
      {sorted.map((t) => (
        // Remount when the server's order changes, so local edits reset.
        <TieCard key={t.teamIds.join(",") + String(t.decided)} tie={t} teamNames={teamNames} />
      ))}
    </section>
  );
}

function TieCard({ tie, teamNames }: { tie: TieToDecide; teamNames: Record<string, string> }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [order, setOrder] = useState(tie.teamIds);
  const [busy, setBusy] = useState(false);
  const changed = order.join(",") !== tie.teamIds.join(",");

  function move(i: number, d: -1 | 1) {
    const next = [...order];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setOrder(next);
  }

  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/tie-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // What this card was loaded with, so a save another organizer made
        // since is refused (409) instead of overwritten.
        body: JSON.stringify({ teamIds: order, expected: { decided: tie.decided, teamIds: tie.teamIds } }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      toast.success(`${tie.label}已決定`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      // Also after a 409: the card remounts with the current order.
      setBusy(false);
      startTransition(() => router.refresh());
    }
  }

  return (
    <div
      className={`rounded-lg border p-3 flex flex-col gap-2 ${
        tie.decided ? "border-border/50" : "border-amber-400/60 bg-amber-400/5"
      }`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <p className={`text-sm font-medium ${tie.decided ? "" : "text-amber-300"}`}>
          {tie.decided ? "" : "⚠ "}
          {tie.label}
          {tie.decided ? "（主辦已決定）" : "需要主辦決定"}
        </p>
      </div>
      {!tie.decided && (
        <p className="text-[11px] text-muted-foreground">
          這幾隊在勝場、對戰、局數比、得失分比全部相同。可以抽籤、加賽或猜拳決定，再在這裡排好順序儲存。決定之前，這幾個名次對應的淘汰賽位置不會自動填入。
        </p>
      )}
      <ol className="flex flex-col divide-y divide-border/40 rounded-md border border-border/40">
        {order.map((id, i) => (
          <li key={id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
            <span className="w-5 text-right tabular-nums text-muted-foreground">{i + 1}</span>
            <span className="flex-1 truncate">{teamNames[id] ?? id.slice(0, 6)}</span>
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label="往上"
              onClick={() => move(i, -1)}
              disabled={busy || i === 0}
            >
              <ArrowUp className="size-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label="往下"
              onClick={() => move(i, 1)}
              disabled={busy || i === order.length - 1}
            >
              <ArrowDown className="size-4" />
            </Button>
          </li>
        ))}
      </ol>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">
          {tie.decided ? "改順序不會更動已填入淘汰賽的隊伍，要到下面的賽程手動修改。" : ""}
        </p>
        <Button size="sm" onClick={save} disabled={busy || (tie.decided && !changed)}>
          {tie.decided ? "更新順序" : "儲存這個順序"}
        </Button>
      </div>
    </div>
  );
}
