"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { formatInTimeZone } from "date-fns-tz";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

const TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";
const when = (iso: string | null) => (iso ? formatInTimeZone(new Date(iso), TZ, "MM/dd HH:mm:ss") : "時間不明");

interface Missing {
  key: string;
  rowNumber: number;
  submittedAt: string | null;
  label: string;
  email: string | null;
}
interface NotApplied {
  id: string;
  status: string;
  reasonLabel: string;
  label: string;
  email: string | null;
  submittedAt: string | null;
}
type FormReport =
  | { kind: "registration" | "waiver"; label: string; ok: false; error: string; setup: boolean }
  | {
      kind: "registration" | "waiver";
      label: string;
      ok: true;
      sheetTitle: string;
      counts: { sheet: number; db: number };
      matched: number;
      extra: number;
      ignored: number;
      duplicateContentRows: number[];
      missing: Missing[];
      notApplied: NotApplied[];
    };
interface Report {
  serviceAccountEmail: string | null;
  forms: FormReport[];
  checkedAt: string;
}
interface ImportResult {
  key: string;
  label: string | null;
  status: "applied" | "needs_review" | "duplicate" | "gone";
  detail?: string;
}

/**
 * 與 Google Sheet 對帳 (D9): per form, the counts on both sides, the sheet
 * rows that never arrived (with one-click import), and what arrived but
 * isn't applied (linking to the review list). Nothing is read until the
 * admin presses the button: each run calls Google.
 */
export function ReconcilePanel() {
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [imported, setImported] = useState<ImportResult[]>([]);

  async function check() {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/reconcile", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      setReport(json as Report);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function importRows(kind: "registration" | "waiver", keys: string[]) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/reconcile/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, keys }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      const results = json.results as ImportResult[];
      setImported((prev) => [...prev, ...results]);
      const applied = results.filter((r) => r.status === "applied").length;
      const review = results.filter((r) => r.status === "needs_review").length;
      toast.success(`補入 ${results.length} 筆：${applied} 筆已套用${review ? `、${review} 筆待處理` : ""}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
    await check();
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">與 Google Sheet 對帳</h2>
        <Button size="sm" onClick={check} disabled={busy}>
          <RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} />
          {report ? "重新對帳" : "開始對帳"}
        </Button>
      </div>
      {!report && (
        <p className="text-xs text-muted-foreground">
          讀取報名表和 waiver 的回應試算表，和系統收到的表單逐筆比對：找出 Sheet 有、系統沒收到的（表單 trigger 停擺），以及收到了但還沒處理好的。
        </p>
      )}
      {report && (
        <p className="text-[11px] text-muted-foreground">
          {formatInTimeZone(new Date(report.checkedAt), TZ, "MM/dd HH:mm")} 對帳
          {report.serviceAccountEmail && <> · service account：<span className="break-all">{report.serviceAccountEmail}</span></>}
        </p>
      )}
      {report?.forms.map((f) => (
        <FormCard key={f.kind} f={f} busy={busy} onImport={importRows} />
      ))}
      {imported.length > 0 && (
        <div className="rounded-lg border border-border/40 p-3 text-xs">
          <p className="font-semibold mb-1">這次補入的結果</p>
          <ul className="flex flex-col gap-1">
            {imported.map((r) => (
              <li key={r.key}>
                <span className="font-medium">{r.label ?? "（已不在漏單清單）"}</span>{" "}
                <span
                  className={
                    r.status === "applied" ? "text-emerald-400" : r.status === "needs_review" ? "text-amber-400" : "text-muted-foreground"
                  }
                >
                  {r.status === "applied" ? "已套用" : r.status === "needs_review" ? "待處理" : r.status === "duplicate" ? "已經補入過" : "已不需要補入"}
                </span>
                {r.detail && <span className="text-muted-foreground"> · {r.detail}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function FormCard({
  f,
  busy,
  onImport,
}: {
  f: FormReport;
  busy: boolean;
  onImport: (kind: "registration" | "waiver", keys: string[]) => void;
}) {
  if (!f.ok) {
    return (
      <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
        <p className="font-semibold">{f.label}</p>
        <p className="mt-1 text-xs text-amber-200 break-words">{f.error}</p>
      </div>
    );
  }
  const problems = f.missing.length + f.notApplied.length;
  return (
    <div className={`rounded-lg border p-3 text-sm ${problems ? "border-amber-500/40" : "border-emerald-500/40"}`}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-semibold">{f.label}</p>
        <p className="text-xs text-muted-foreground tabular-nums">
          Sheet {f.counts.sheet} 筆 · 系統 {f.counts.db} 筆
        </p>
      </div>
      <p className="text-[11px] text-muted-foreground">
        分頁「{f.sheetTitle}」· 對上 {f.matched} 筆
        {f.extra > 0 && ` · 系統多 ${f.extra} 筆（手動補件、測試送出等，Sheet 上沒有）`}
        {f.ignored > 0 && ` · 已忽略 ${f.ignored} 筆`}
      </p>
      {f.duplicateContentRows.length > 0 && (
        <p className="text-[11px] text-muted-foreground">
          第 {f.duplicateContentRows.join("、")} 列和已補入的一列內容完全相同（同一份內容送了兩次），不需要再補入
        </p>
      )}
      {problems === 0 && <p className="mt-2 text-xs text-emerald-400">沒有漏單，也沒有待處理的送出。</p>}

      {f.missing.length > 0 && (
        <div className="mt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-amber-300">Sheet 有、系統沒收到（{f.missing.length}）</p>
            <Button
              size="sm"
              variant="outline"
              className="h-7"
              disabled={busy}
              onClick={() => onImport(f.kind, f.missing.map((m) => m.key))}
            >
              全部補入
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">表單 trigger 沒有送到。補入會和表單送出走同一套流程。</p>
          <ul className="mt-1.5 flex flex-col divide-y divide-border/40">
            {f.missing.map((m) => (
              <li key={m.key} className="flex items-center gap-2 py-1.5">
                <div className="flex-1 min-w-0">
                  <p className="truncate font-medium">{m.label}</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    第 {m.rowNumber} 列 · {when(m.submittedAt)}
                    {m.email && ` · ${m.email}`}
                  </p>
                </div>
                <Button size="sm" variant="ghost" className="h-7 shrink-0" disabled={busy} onClick={() => onImport(f.kind, [m.key])}>
                  補入
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {f.notApplied.length > 0 && (
        <div className="mt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-amber-300">收到了但還沒處理好（{f.notApplied.length}）</p>
            <Link href="/admin/teams#review" className="text-xs underline underline-offset-2">
              到待處理清單
            </Link>
          </div>
          <ul className="mt-1.5 flex flex-col divide-y divide-border/40">
            {f.notApplied.map((d) => (
              <li key={d.id} className="py-1.5">
                <p className="truncate">
                  <span className="font-medium">{d.label}</span>{" "}
                  <span className="text-xs text-amber-300">{d.reasonLabel}</span>
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {when(d.submittedAt)}
                  {d.email && ` · ${d.email}`}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
