"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { GroupingStrategy } from "@/lib/db/types";
import { strategyDescription, strategyLabel } from "@/lib/classifiers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

// Derived from lib/classifiers, so a new strategy can't be missing here —
// a hand-written table without `balanced` is what crashed /admin/teams.
function strategyCopy(strategy: GroupingStrategy) {
  return {
    label: `一鍵分隊（${strategyLabel(strategy)}）`,
    describe: `${strategyDescription(strategy)}，並均衡人數、性別、位置與實力。`,
  };
}

// Common footnote appended to every strategy description so admins know the
// generated names are placeholders and where to rename. The count comes from
// the tournament's format rather than being spelled 8, since the whole point
// of the 6-team formats is that it isn't always 8.
function namingHint(teamCount: number): string {
  return `隊名產生為「隊伍 1」…「隊伍 ${teamCount}」,比賽當天球員取名後在隊伍卡片上手動改。`;
}

export function GenerateTeamsButton({
  tournamentId,
  existingCount,
  strategy,
  teamCount,
  teamsPublicAt = null,
  disabled = false,
}: {
  tournamentId: string;
  existingCount: number;
  strategy: GroupingStrategy;
  /** How many teams the tournament's schedule format asks for. */
  teamCount: number;
  teamsPublicAt?: string | null;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const copy = strategyCopy(strategy);
  const willReplace = existingCount > 0;
  // Roster is already visible to participants — flag the regen aggressively
  // so admin doesn't accidentally reshuffle after people have checked their
  // teams.
  const alreadyPublic =
    teamsPublicAt !== null && new Date(teamsPublicAt) <= new Date();

  async function run() {
    setBusy(true);
    setPinError(null);
    try {
      const res = await fetch("/api/admin/teams/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tournamentId,
          expectedTeamCount: existingCount,
          ...(willReplace ? { pin } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (res.status === 401 && willReplace) {
          setPinError(json.error === "pin_required" ? "請輸入 PIN" : "PIN 不正確");
          return;
        }
        throw new Error(json.error || "失敗");
      }
      const notes = (json.notes ?? []) as string[];
      toast.success(`已產生 ${json.teams} 個隊伍`, {
        // D15 / D23: teams that took players from another category or
        // missing-data fill-ins. Also shown on each card on the board.
        description: notes.length > 0 ? notes.join("；") : undefined,
      });
      setOpen(false);
      setPin("");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) {
          setPin("");
          setPinError(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={disabled}>{copy.label}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>產生隊伍?</DialogTitle>
          <DialogDescription>
            {willReplace ? (
              <>
                將刪除目前 {existingCount} 個隊伍,重新分成 {teamCount} 隊(策略:{strategyLabel(strategy)})。尚未開打的賽程也會一併清空,分隊後要重新產生賽程。
                <span className="block mt-2 text-[11px]">
                  {namingHint(teamCount)}
                </span>
              </>
            ) : (
              <>
                分成 {teamCount} 隊,{copy.describe}
                <span className="block mt-2 text-[11px]">
                  {namingHint(teamCount)}
                </span>
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        {alreadyPublic && willReplace && (
          <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
            ⚠ 名單已對參賽者公開,重新分隊會改變已公佈的組成。
            若確定要改,建議同時到頁首把「公開時間」重設為未來時間或「取消公開」。
          </div>
        )}
        {willReplace && (
          <div className="flex flex-col gap-1.5">
            <Input
              type="password"
              inputMode="numeric"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="輸入你的 PIN 以確認"
              autoFocus
              disabled={busy}
            />
            {pinError && <p className="text-xs text-red-400">{pinError}</p>}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            取消
          </Button>
          <Button
            onClick={run}
            disabled={busy || (willReplace && pin.length < 4)}
            variant={willReplace ? "destructive" : "default"}
          >
            {busy ? "處理中…" : willReplace ? "確認重新分隊" : "確認產生"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
