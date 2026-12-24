"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";

// datetime-local is wall-clock digits; read and write them in APP_TZ (same
// as PublishTimePicker).
function toLocal(iso: string | null): string {
  return iso ? formatInTimeZone(new Date(iso), TZ, "yyyy-MM-dd'T'HH:mm") : "";
}
function fromLocal(local: string): string {
  return local ? fromZonedTime(local, TZ).toISOString() : "";
}

/**
 * This year's dates: registration window and match day. Saved on its own,
 * apart from the big settings form, because "start new season" (D17) blanks
 * exactly these and the organizer's next job is to fill them in — the
 * amber notice says so until they do.
 */
export function SeasonDatesForm({
  tournamentId,
  year,
  opensAt,
  closesAt,
  matchDay,
}: {
  tournamentId: string;
  year: number;
  opensAt: string | null;
  closesAt: string | null;
  matchDay: string | null;
}) {
  const router = useRouter();
  const [opens, setOpens] = useState(toLocal(opensAt));
  const [closes, setCloses] = useState(toLocal(closesAt));
  const [day, setDay] = useState(matchDay ?? "");
  const [busy, setBusy] = useState(false);

  const missing = [
    !opensAt && "報名開始時間",
    !closesAt && "報名截止時間",
    !matchDay && "比賽日",
  ].filter(Boolean);
  const dirty =
    opens !== toLocal(opensAt) || closes !== toLocal(closesAt) || day !== (matchDay ?? "");
  const orderProblem = opens && closes && opens >= closes ? "截止時間要晚於開始時間" : null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/tournament/${tournamentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          registration_opens_at: fromLocal(opens),
          registration_closes_at: fromLocal(closes),
          match_day_date: day,
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? "儲存失敗");
      }
      toast.success("日期已儲存");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-3 rounded-lg border border-border/40 p-3">
      <h2 className="text-sm font-semibold">{year} 年日期</h2>
      {missing.length > 0 && (
        <p className="flex gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          尚未填寫：{missing.join("、")}
        </p>
      )}
      <fieldset disabled={busy} className="flex flex-col gap-3 min-w-0 disabled:opacity-60">
        <div>
          <Label htmlFor="reg-opens">報名開始</Label>
          <Input id="reg-opens" type="datetime-local" value={opens} onChange={(e) => setOpens(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="reg-closes">報名截止</Label>
          <Input id="reg-closes" type="datetime-local" value={closes} onChange={(e) => setCloses(e.target.value)} />
          <p className="mt-1 text-xs text-muted-foreground">截止後才送出的報名不會直接加入，會列入待處理表單</p>
        </div>
        <div>
          <Label htmlFor="match-day">比賽日</Label>
          <Input id="match-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        </div>
        {orderProblem && <p className="text-xs text-amber-400">{orderProblem}</p>}
        <Button type="submit" disabled={!dirty || !!orderProblem}>
          {busy ? "儲存中…" : "儲存日期"}
        </Button>
      </fieldset>
    </form>
  );
}
