"use client";

import { useState } from "react";
import { toast } from "sonner";
import { formatInTimeZone } from "date-fns-tz";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

const TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";

interface Preview {
  formLabel: string;
  headerSource: "sheet" | "pasted";
  label: string;
  email: string | null;
  submittedAt: string | null;
  timeZone: string;
  timeZoneFromSheet: boolean;
  fields: { title: string; value: string }[];
  warnings: string[];
  alreadyImported: boolean;
}

const TEXTAREA =
  "w-full rounded-md border border-input bg-transparent px-2.5 py-2 text-sm font-mono dark:bg-input/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50";

/**
 * 手動補件 (D9): paste one row copied from the response sheet → preview how
 * it was read → submit through the same path as a form submission. The
 * header row comes from the sheet when the service account can read it;
 * otherwise the admin pastes it too.
 */
export function ManualSubmission({ regLabel }: { regLabel: string }) {
  const [kind, setKind] = useState<"registration" | "waiver">("registration");
  const [header, setHeader] = useState("");
  const [needHeader, setNeedHeader] = useState<string | null>(null);
  const [showHeader, setShowHeader] = useState(false);
  const [row, setRow] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);

  function reset() {
    setPreview(null);
  }

  async function post(action: "preview" | "submit") {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/manual-submission", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, kind, row, ...(header.trim() ? { header } : {}) }),
      });
      const json = await res.json();
      if (json.needHeader) {
        setNeedHeader(json.reason);
        setShowHeader(true);
        setPreview(null);
        return;
      }
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      if (action === "preview") {
        setPreview(json as Preview);
        return;
      }
      if (json.status === "applied") toast.success(`已補入：${json.detail}`);
      else toast.warning(`已存入，但需要處理：${json.detail}`);
      setRow("");
      setPreview(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3 border-t border-border/40 pt-4">
      <div>
        <h2 className="text-sm font-semibold">手動補件</h2>
        <p className="text-xs text-muted-foreground">
          從回應試算表複製一整列貼上（點左邊的列號再複製），確認預覽後送出，和表單送出走同一套流程。
        </p>
      </div>
      <div className="flex gap-2">
        {(["registration", "waiver"] as const).map((k) => (
          <Button
            key={k}
            size="sm"
            variant={kind === k ? "default" : "outline"}
            onClick={() => {
              setKind(k);
              setNeedHeader(null);
              setHeader("");
              setShowHeader(false);
              reset();
            }}
            disabled={busy}
          >
            {k === "waiver" ? "Waiver" : regLabel}
          </Button>
        ))}
      </div>

      {showHeader ? (
        <div>
          <Label htmlFor="ms-header" className="text-xs">
            標題列（試算表的第一列）
          </Label>
          {needHeader && <p className="mb-1 text-[11px] text-amber-300 break-words">{needHeader}</p>}
          <textarea
            id="ms-header"
            rows={2}
            className={TEXTAREA}
            value={header}
            onChange={(e) => {
              setHeader(e.target.value);
              reset();
            }}
            placeholder="時間戳記	姓名	Email	…"
          />
        </div>
      ) : (
        <button
          type="button"
          className="self-start text-[11px] text-muted-foreground underline underline-offset-2"
          onClick={() => setShowHeader(true)}
        >
          自己貼標題列（預設從試算表讀）
        </button>
      )}

      <div>
        <Label htmlFor="ms-row" className="text-xs">
          要補的那一列
        </Label>
        <textarea
          id="ms-row"
          rows={3}
          className={TEXTAREA}
          value={row}
          onChange={(e) => {
            setRow(e.target.value);
            reset();
          }}
          placeholder="2026/12/21 下午 11:39:05	王小明	ming@example.com	…"
        />
      </div>

      {!preview ? (
        <Button onClick={() => post("preview")} disabled={busy || !row.trim()}>
          預覽
        </Button>
      ) : (
        <div className="flex flex-col gap-2 rounded-lg border border-border/60 p-3 text-sm">
          <p className="font-semibold">
            {preview.formLabel}：{preview.label}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {preview.submittedAt
              ? `送出時間 ${formatInTimeZone(new Date(preview.submittedAt), TZ, "yyyy/MM/dd HH:mm:ss")}`
              : "沒有送出時間"}
            {" · "}標題列{preview.headerSource === "sheet" ? "從試算表讀取" : "用貼上的"}
          </p>
          {preview.submittedAt && !preview.timeZoneFromSheet && (
            // Without the sheet, the pasted timestamp was read in the app's
            // zone; a sheet in another zone would put it hours off.
            <p className="text-[11px] text-amber-300">
              讀不到試算表，時間戳記是當成 {preview.timeZone} 的時間解讀的。試算表的時區在試算表的「檔案」→「設定」；如果不是這個時區（例如台灣時間），存進去的送出時間會差好幾個小時。
            </p>
          )}
          <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1 text-xs">
            {preview.fields.map((f) => (
              <div key={f.title} className="contents">
                <dt className="truncate text-muted-foreground">{f.title}</dt>
                <dd className="break-words">{f.value}</dd>
              </div>
            ))}
          </dl>
          {preview.warnings.map((w) => (
            <p key={w} className="text-xs text-amber-300">
              ⚠ {w}
            </p>
          ))}
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={reset} disabled={busy}>
              修改
            </Button>
            <Button className="flex-1" onClick={() => post("submit")} disabled={busy || preview.alreadyImported}>
              確認送出
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
