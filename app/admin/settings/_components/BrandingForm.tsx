"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { THEME_COLORS, themeOf } from "@/lib/theme";
import { checkLogo } from "@/lib/logo";

/**
 * The cup's theme color and logo (D25). Saved on their own, each on its own
 * action: both are undone by choosing again, so no PIN and no save button.
 *
 * The logo is checked here first only to answer quickly; the server checks
 * the bytes again and is the one that counts.
 */
export function BrandingForm({
  tournamentId,
  themeColor,
  logoSrc,
  disabled,
}: {
  tournamentId: string;
  themeColor: string;
  logoSrc: string | null;
  disabled: boolean;
}) {
  const router = useRouter();
  const current = themeOf(themeColor).key;
  const [busy, setBusy] = useState<null | "color" | "logo">(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function call(input: RequestInfo, init: RequestInit, done: string) {
    const res = await fetch(input, init);
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(j.error ?? "儲存失敗");
    }
    toast.success(done);
    router.refresh();
  }

  async function pickColor(key: string) {
    if (key === current || busy) return;
    setBusy("color");
    try {
      await call(
        `/api/admin/tournament/${tournamentId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ theme_color: key }),
        },
        "主題色已更新",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function upload(file: File) {
    const check = checkLogo(new Uint8Array(await file.arrayBuffer()));
    if (!check.ok) {
      toast.error(check.error);
      return;
    }
    setBusy("logo");
    try {
      const form = new FormData();
      form.append("file", file);
      await call("/api/admin/logo", { method: "POST", body: form }, "logo 已更新");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove() {
    setBusy("logo");
    try {
      await call("/api/admin/logo", { method: "DELETE" }, "logo 已移除");
      setConfirmRemove(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border/40 p-3">
      <h2 className="text-sm font-semibold">主題色和 logo</h2>
      <p className="text-xs text-muted-foreground">
        顯示在每一頁的標題列、按鈕和強調色，以及瀏覽器的頂部顏色。手機主畫面的圖示和 App 名稱固定是
        VolleyPal。
      </p>

      <div>
        <p className="mb-1.5 text-xs text-muted-foreground">主題色</p>
        <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="主題色">
          {THEME_COLORS.map((c) => {
            const selected = c.key === current;
            return (
              <button
                key={c.key}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={disabled || busy !== null}
                onClick={() => pickColor(c.key)}
                className={`flex flex-col items-center gap-1 rounded-md border px-1 py-2 text-xs transition disabled:opacity-60 ${
                  selected ? "border-foreground/70 bg-white/5" : "border-border/40 hover:bg-white/5"
                }`}
              >
                <span
                  className="flex size-7 items-center justify-center rounded-full"
                  style={{ background: c.primary }}
                >
                  {selected && <Check className="size-4 text-slate-950" aria-hidden />}
                </span>
                {c.label}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <p className="mb-1.5 text-xs text-muted-foreground">logo</p>
        <div className="flex items-center gap-3">
          <div className="flex size-14 shrink-0 items-center justify-center rounded-md border border-border/40 bg-background">
            {logoSrc ? (
              <Image
                src={logoSrc}
                alt="目前的 logo"
                width={48}
                height={48}
                unoptimized
                className="size-12 object-contain"
              />
            ) : (
              <span className="text-[10px] text-muted-foreground">未上傳</span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileRef}
              type="file"
              // A hint for the picker only; the server checks the bytes.
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
              }}
            />
            <Button
              type="button"
              size="sm"
              disabled={disabled || busy !== null}
              onClick={() => fileRef.current?.click()}
            >
              {busy === "logo" ? "處理中…" : logoSrc ? "更換 logo" : "上傳 logo"}
            </Button>
            {logoSrc &&
              (confirmRemove ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={disabled || busy !== null}
                    onClick={remove}
                  >
                    確定移除
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy !== null}
                    onClick={() => setConfirmRemove(false)}
                  >
                    取消
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={disabled || busy !== null}
                  onClick={() => setConfirmRemove(true)}
                >
                  移除 logo
                </Button>
              ))}
          </div>
        </div>
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          PNG、JPG 或 WebP，200KB 以內（不接受 SVG）。建議用正方形、透明背景的圖。
        </p>
      </div>
    </section>
  );
}
