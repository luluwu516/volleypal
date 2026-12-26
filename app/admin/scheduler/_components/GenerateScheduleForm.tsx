"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Lock } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { IntField } from "@/components/admin/IntField";
import { intInputIssue, parseIntInput } from "@/lib/intInput";
import { SCHEDULE_STARTED_MESSAGE } from "@/lib/scheduler";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

interface Props {
  tournamentId: string;
  defaultCourts: number;
  defaultDuration: number;
  existingCount: number;
  /** Matches live or finished: the schedule can't be regenerated then. */
  startedCount: number;
  teamCount: number;
  /** From the derived format; null when the settings make no format. */
  numTeams: number | null;
  /** Team mode: why the confirmed teams can't be scheduled yet, if so. */
  blockedReason?: string | null;
  /** tournaments.match_day_date ("YYYY-MM-DD"), if set. */
  matchDayDate: string | null;
  /** tournaments.day_starts_at ("HH:MM[:SS]"); null = 09:00. */
  dayStartsAt: string | null;
}

/** The match day at the settings' start time; next Saturday if no date is set. */
function defaultStart(matchDayDate: string | null, dayStartsAt: string | null): string {
  const time = (dayStartsAt ?? "09:00").slice(0, 5);
  if (matchDayDate) return `${matchDayDate}T${time}`;
  const d = new Date();
  const day = d.getDay();
  const daysUntilSat = (6 - day + 7) % 7 || 7;
  d.setDate(d.getDate() + daysUntilSat);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${time}`;
}

export function GenerateScheduleForm({
  tournamentId,
  defaultCourts,
  defaultDuration,
  existingCount,
  startedCount,
  teamCount,
  numTeams,
  blockedReason = null,
  matchDayDate,
  dayStartsAt,
}: Props) {
  // Same rule as the route, shown before the button rather than after it.
  const locked = startedCount > 0;
  const router = useRouter();
  const [courts, setCourts] = useState(String(defaultCourts));
  const [duration, setDuration] = useState(String(defaultDuration));
  const [startsAt, setStartsAt] = useState(() => defaultStart(matchDayDate, dayStartsAt));
  const [busy, setBusy] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);

  async function submit(pinToUse?: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/schedule/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tournamentId,
          numCourts: parseIntInput(courts),
          matchDurationMin: parseIntInput(duration),
          startsAt: new Date(startsAt).toISOString(),
          ...(pinToUse ? { pin: pinToUse } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        // Server tells us a PIN is needed (regeneration guard). Open dialog.
        if (json.error === "pin_required") {
          setPinOpen(true);
          return;
        }
        throw new Error(json.error || "失敗");
      }
      toast.success(`已生成 ${json.matches} 場比賽`);
      setPinOpen(false);
      setPin("");
      setPinError(null);
      router.refresh();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (pinOpen) setPinError(msg);
      else toast.error(msg);
    } finally {
      // Always reset — router.refresh() re-runs server components but keeps
      // client state, so without this the button sticks on "生成中…" after
      // a successful run.
      setBusy(false);
    }
  }

  async function run() {
    // Required count comes from the format, not a constant: a 6-team format
    // needs 6, and hardcoding 8 here blocked the emergency downsize at the
    // last step even though everything behind it supported it.
    if (blockedReason) {
      toast.error(blockedReason);
      return;
    }
    if (numTeams === null) {
      toast.error("賽事設定無法組成賽制，請先到賽事設定修正。");
      return;
    }
    if (teamCount !== numTeams) {
      toast.error(
        `賽事設定為 ${numTeams} 隊,目前是 ${teamCount} 隊。請先重新分隊,或到賽事設定改隊伍數。`,
      );
      return;
    }
    const issue = intInputIssue("場地數", courts) ?? intInputIssue("每場 (分)", duration);
    if (issue) {
      toast.error(issue);
      return;
    }
    await submit();
  }

  async function submitWithPin(e: React.FormEvent) {
    e.preventDefault();
    setPinError(null);
    await submit(pin);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">生成 / 重排賽程</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div>
          <IntField id="courts" label="場地數" value={courts} onChange={setCourts} min={1} max={6} />
        </div>
        <div>
          <IntField
            id="duration"
            label="每場 (分)"
            value={duration}
            onChange={setDuration}
            min={10}
            max={120}
          />
        </div>
        <div>
          <Label htmlFor="start">起始時間</Label>
          {/* iOS Safari sizes input[type=datetime-local] from its native
              control's intrinsic content width and overflows the card on
              narrow phones (iPhone 13 mini, 375pt) despite w-full/min-w-0.
              appearance-none drops that native sizing; max-w-full and the
              smaller text keep it inside the container. */}
          <Input
            id="start"
            type="datetime-local"
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
            className="appearance-none max-w-full text-sm"
          />
        </div>
        {locked ? (
          <p className="text-xs text-amber-400">⚠ {SCHEDULE_STARTED_MESSAGE}。</p>
        ) : (
          existingCount > 0 && (
            <p className="text-xs text-amber-400">
              ⚠ 已有 {existingCount} 場比賽。重新產生會清除全部場次（含已取消的、已指派的裁判和隊伍）後重排，需再次輸入 PIN。
            </p>
          )
        )}
        <Button onClick={run} disabled={busy || locked}>
          {busy ? "生成中…" : "生成賽程"}
        </Button>
      </CardContent>

      <Dialog
        open={pinOpen}
        onOpenChange={(o) => {
          setPinOpen(o);
          if (!o) {
            setPin("");
            setPinError(null);
            setBusy(false);
          }
        }}
      >
        <DialogContent className="border-amber-500/50" showCloseButton={false}>
          <form onSubmit={submitWithPin} className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <Lock className="size-5 text-amber-400" />
              <DialogTitle>確認重排賽程</DialogTitle>
            </div>
            <DialogDescription>
              已有賽程存在，輸入你的 PIN 以確認要清除全部場次並重新產生。
            </DialogDescription>
            <Input
              type="password"
              inputMode="numeric"
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="PIN"
              disabled={busy}
            />
            {pinError && <p className="text-sm text-red-400">{pinError}</p>}
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPinOpen(false)}
                disabled={busy}
                className="flex-1"
              >
                取消
              </Button>
              <Button
                type="submit"
                disabled={busy || pin.length < 4}
                className="flex-1"
              >
                {busy ? "重排中…" : "確認重排"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
