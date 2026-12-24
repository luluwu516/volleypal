"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Check, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { downloadBackup } from "@/app/admin/settings/_components/ExportButton";
import {
  DEFAULT_CLEAR,
  DEFAULT_DISABLE_OTHER_ADMINS,
  DEFAULT_RESET,
  applyClearImplications,
  confirmNameMatches,
  newSeasonIssue,
  normalizeName,
  type ClearChoice,
  type ResetChoice,
} from "@/lib/newSeason";

export interface SeasonCounts {
  registrations: number;
  waivers: number;
  formSubmissions: number;
  teams: number;
  matches: number;
  announcements: number;
  otherAdmins: number;
}

/**
 * D17, in five steps. A new season is nearly always the next cup on this
 * shared deployment, so it asks for the new name and year, and resets last
 * cup's venue, links and branding unless unticked.
 *
 * Steps 2–5 stay disabled until step 1's download has actually produced a
 * file: the server keeps its own snapshot regardless,
 * but the organizer's copy is the one they can open without the developer.
 */
export function NewSeasonWizard({
  name,
  year,
  thisYear,
  matchDayAhead,
  counts,
}: {
  name: string;
  year: number;
  /** Today's year in the event's timezone: the new year's starting value. */
  thisYear: number;
  /** The match day, if it hasn't passed yet: probably the wrong moment. */
  matchDayAhead: string | null;
  counts: SeasonCounts;
}) {
  const router = useRouter();
  const [downloaded, setDownloaded] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [clear, setClear] = useState<ClearChoice>(DEFAULT_CLEAR);
  const [reset, setReset] = useState<ResetChoice>(DEFAULT_RESET);
  const [disableOthers, setDisableOthers] = useState(DEFAULT_DISABLE_OTHER_ADMINS);
  const [newName, setNewName] = useState("");
  // Never below the current year: that's refused anyway.
  const [newYear, setNewYear] = useState(String(Math.max(thisYear, year)));
  const [typedName, setTypedName] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { effective, forced } = applyClearImplications(clear);
  const nameOk = confirmNameMatches(typedName, name);
  const next = { name: normalizeName(newName), year: Number(newYear) };
  const nextIssue = newSeasonIssue(next, { name, year });

  async function download() {
    setDownloading(true);
    try {
      setDownloaded(await downloadBackup());
    } catch (e) {
      toast.error(`下載失敗：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setDownloading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/new-season", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pin,
          confirm_name: typedName,
          expected_name: name,
          expected_year: year,
          new_name: next.name,
          new_year: next.year,
          clear: effective,
          reset,
          disable_other_admins: disableOthers,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        error?: string;
        name?: string;
        year?: number;
      };
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      toast.success(`已開始「${j.name} · ${j.year}」，請到賽事設定填寫報名時間、比賽日和其他資訊`);
      router.push("/admin/settings");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        把「{name} · {year}」清空，交給下一屆（通常是下一個盃賽）使用。網址不變。
      </p>
      {matchDayAhead && (
        <p className="flex gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
          <AlertTriangle className="size-4 shrink-0 mt-0.5" aria-hidden />
          這一屆的比賽日（{matchDayAhead}）還沒到。確定要現在開始新一屆嗎？
        </p>
      )}

      <Step n={1} title="下載備份">
        <p className="text-xs text-muted-foreground">
          歷屆資料只存在備份檔裡。下載完成後才能進行下一步，請確認檔案存在安全的地方。
        </p>
        <Button variant="outline" onClick={download} disabled={downloading}>
          {downloaded ? <Check className="size-4" /> : <Download className="size-4" />}
          {downloading ? "下載中…" : downloaded ? "再下載一次" : "下載賽事資料 (JSON)"}
        </Button>
        {downloaded && (
          <p className="text-xs text-emerald-400">已下載 {downloaded}</p>
        )}
      </Step>

      <fieldset
        disabled={!downloaded || busy}
        className="flex flex-col gap-5 min-w-0 disabled:opacity-50"
      >
        <Step n={2} title="新的賽事名稱和年份">
          <label className="text-xs text-muted-foreground" htmlFor="new-name">
            新的賽事名稱
          </label>
          <Input
            id="new-name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="例如：2028 北加台灣人排球盃"
            maxLength={120}
            autoComplete="off"
          />
          <label className="text-xs text-muted-foreground" htmlFor="new-year">
            年份
          </label>
          <Input
            id="new-year"
            type="number"
            inputMode="numeric"
            min={year}
            value={newYear}
            onChange={(e) => setNewYear(e.target.value)}
            className="w-28"
          />
          <p className="text-xs text-muted-foreground">
            同一年的另一個盃賽，年份可以不變，但不能早於目前的 {year} 年。
          </p>
          {nextIssue && newName.trim() !== "" && (
            <p className="text-xs text-amber-300">{nextIssue}</p>
          )}
        </Step>

        <Step n={3} title="選擇要清空的資料">
          <Toggle
            checked={effective.registrations}
            onChange={(v) => setClear({ ...clear, registrations: v })}
            label="報名資料"
            detail={`報名 ${counts.registrations} 人、waiver ${counts.waivers} 筆、表單紀錄 ${counts.formSubmissions} 筆`}
          />
          <Toggle
            checked={effective.teams}
            forced={forced.teams}
            onChange={(v) => setClear({ ...clear, teams: v })}
            label="隊伍"
            detail={`${counts.teams} 隊`}
            forcedNote="清空報名時一併清空"
          />
          <Toggle
            checked={effective.matches}
            forced={forced.matches}
            onChange={(v) => setClear({ ...clear, matches: v })}
            label="賽程與比分"
            detail={`${counts.matches} 場`}
            forcedNote="清空隊伍時一併清空"
          />
          <Toggle
            checked={effective.announcements}
            onChange={(v) => setClear({ ...clear, announcements: v })}
            label="公告"
            detail={`${counts.announcements} 則`}
          />
          <p className="text-xs text-muted-foreground pt-1">
            以下是上一個盃賽的設定，預設清空；同一個盃賽的話可以取消勾選保留：
          </p>
          <Toggle
            checked={reset.venue}
            onChange={(v) => setReset({ ...reset, venue: v })}
            label="場地與餐廳資訊"
            detail="地址、交通、附近、午餐飲料、晚餐"
          />
          <Toggle
            checked={reset.links}
            onChange={(v) => setReset({ ...reset, links: v })}
            label="規則與表單連結"
            detail="規則文件、報名表與 waiver 網址、回應試算表"
          />
          <Toggle
            checked={reset.branding}
            onChange={(v) => setReset({ ...reset, branding: v })}
            label="主題色和 logo"
            detail="主題色改回橘色，移除 logo"
          />
          <Toggle
            checked={disableOthers}
            onChange={setDisableOthers}
            label="停用其他管理員"
            detail={
              counts.otherAdmins > 0
                ? `${counts.otherAdmins} 位，停用後無法重新啟用，只能重新新增`
                : "目前沒有其他管理員"
            }
            danger
            plain
          />
        </Step>

        <Step n={4} title="確認變更">
          <ul className="text-sm list-disc pl-5 flex flex-col gap-1">
            <li>
              賽事名稱：{name} → {next.name || "（尚未填寫）"}
            </li>
            <li>
              年份：{year} → {Number.isInteger(next.year) ? next.year : "（尚未填寫）"}
            </li>
            <li>報名開始 / 截止時間、比賽日、隊伍公開時間會清空，請之後到賽事設定重新填寫</li>
            <li>賽制、場地數、比賽時間等設定保留，請到賽事設定確認</li>
          </ul>
        </Step>

        <Step n={5} title="輸入目前的賽事名稱和 PIN">
          <form onSubmit={submit} className="flex flex-col gap-2">
            <label className="text-xs text-muted-foreground" htmlFor="confirm-name">
              請輸入「{name}」
            </label>
            <Input
              id="confirm-name"
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
            />
            <Input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="輸入你的 PIN"
            />
            {error && <p className="text-sm text-red-400">{error}</p>}
            <Button
              type="submit"
              variant="destructive"
              disabled={!nameOk || pin.length < 4 || nextIssue !== null}
            >
              {busy ? "處理中…" : nextIssue ? "請先填寫新的賽事名稱和年份" : `清空並開始「${next.name} · ${next.year}」`}
            </Button>
          </form>
        </Step>
      </fieldset>
    </div>
  );
}

function Step({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">
        <span className="text-muted-foreground mr-1.5">{n}.</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  detail,
  forced = false,
  forcedNote,
  danger = false,
  plain = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  detail: string;
  forced?: boolean;
  forcedNote?: string;
  danger?: boolean;
  /** Label says what checking does; no 清空 / 保留 prefix. */
  plain?: boolean;
}) {
  return (
    <label className="flex items-start gap-2.5 text-sm has-[:disabled]:opacity-70">
      <input
        type="checkbox"
        className={`mt-1 size-4 ${danger ? "accent-red-500" : "accent-amber-500"}`}
        checked={checked}
        disabled={forced}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="flex flex-col">
        <span className={danger && checked ? "text-red-400" : undefined}>
          {plain ? label : `${checked ? "清空" : "保留"}：${label}`}
        </span>
        <span className="text-xs text-muted-foreground">
          {forced && forcedNote ? `${detail} · ${forcedNote}` : detail}
        </span>
      </span>
    </label>
  );
}
