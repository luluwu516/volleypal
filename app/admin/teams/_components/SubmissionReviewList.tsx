"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { formatInTimeZone } from "date-fns-tz";
import type { FormSubmission } from "@/lib/db/types";
import { Button } from "@/components/ui/button";
import { ReplaceRosterDialog, type ReplacePreview } from "./ReplaceRosterDialog";
import { EMAIL_ALIASES, normalizeResponses, pick, pickName } from "@/lib/forms/parse";
import {
  FORCEABLE_REASONS,
  FORM_TYPE_LABEL,
  REVIEW_REASON_LABEL,
  type ReviewAction,
} from "@/lib/forms/review";

const TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";

/**
 * Form submissions an admin has to decide on (D21): ones the webhook
 * couldn't apply on its own, and ones that were stored but never processed
 * (stuck). Like 未配對 waiver, the section only renders when there's
 * something in it.
 *
 * Ignored items stay reachable in a collapsed list, because ignoring is
 * reversible — the whole point of storing every submission is that nothing
 * an admin does here loses data.
 */
export function SubmissionReviewList({
  open,
  ignored,
  disabled = false,
}: {
  /** needs_review rows, plus stuck 'received' rows (reason null). */
  open: FormSubmission[];
  ignored: FormSubmission[];
  disabled?: boolean;
}) {
  if (open.length === 0 && ignored.length === 0) return null;

  return (
    // Anchor for the reconcile page's "到待處理清單" link.
    <section id="review" className="scroll-mt-16">
      {open.length > 0 && (
        <>
          <h2 className="text-xs font-semibold mb-2 text-muted-foreground uppercase tracking-wider">
            待處理表單 ({open.length})
          </h2>
          <ul className="flex flex-col divide-y divide-border/40 rounded-lg border border-amber-500/40 bg-amber-500/5">
            {open.map((s) => (
              <SubmissionRow key={s.id} sub={s} disabled={disabled} />
            ))}
          </ul>
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            系統收到但無法自動處理的表單。資料都已保存，處理方式不會刪除原始內容。
          </p>
        </>
      )}
      {ignored.length > 0 && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            已忽略 {ignored.length} 筆
          </summary>
          <ul className="mt-1.5 flex flex-col divide-y divide-border/40 rounded-lg border border-border/40">
            {ignored.map((s) => (
              <SubmissionRow key={s.id} sub={s} disabled={disabled} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function SubmissionRow({
  sub,
  disabled,
}: {
  sub: FormSubmission;
  disabled: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<ReviewAction | null>(null);
  // 以新名單取代: the plan the PIN dialog shows; null = dialog closed.
  const [replacePlan, setReplacePlan] = useState<ReplacePreview | null>(null);
  const [, startTransition] = useTransition();

  const responses =
    sub.responses && typeof sub.responses === "object" && !Array.isArray(sub.responses)
      ? normalizeResponses(sub.responses as Record<string, unknown>)
      : {};
  // A team form has a 姓名 / Email per member; the captain's identify the row.
  const isTeam = sub.form_type === "team_registration";
  const teamName = isTeam ? pick(responses, ["隊伍名稱", "隊名"]) : null;
  const captainName = isTeam ? pick(responses, ["隊長姓名"]) : null;
  const name = isTeam
    ? teamName && `${teamName}${captainName ? `（隊長 ${captainName}）` : ""}`
    : pickName(responses);
  const email = isTeam ? pick(responses, ["隊長 email", "隊長email"]) : pick(responses, EMAIL_ALIASES);
  const reason = sub.review_reason ?? "stuck";
  const isIgnored = sub.status === "ignored";
  const canApply = !isIgnored && FORCEABLE_REASONS.has(reason);

  // Fetch the plan first, then open the dialog with it — the admin types the
  // PIN after reading who is kept, added and removed.
  async function openReplace() {
    setBusy("apply");
    try {
      const res = await fetch(`/api/admin/submissions/${sub.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview" }),
      });
      const j = (await res.json().catch(() => ({}))) as ReplacePreview & { error?: string };
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      setReplacePlan(j);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      startTransition(() => router.refresh());
    } finally {
      setBusy(null);
    }
  }

  async function confirmReplace(pin: string) {
    const plan = replacePlan!;
    const res = await fetch(`/api/admin/submissions/${sub.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "apply",
        pin,
        expected: {
          kept: plan.kept.map((m) => m.email),
          added: plan.added.map((m) => m.email),
          removed: plan.removed.map((m) => m.email),
        },
      }),
    });
    const j = (await res.json().catch(() => ({}))) as { error?: string; message?: string; detail?: string };
    // Thrown → shown in the dialog, which stays open for another try.
    if (!res.ok) throw new Error(j.message ?? j.error ?? `HTTP ${res.status}`);
    setReplacePlan(null);
    toast.success(j.detail ?? "已取代名單");
    startTransition(() => router.refresh());
  }

  async function act(action: ReviewAction) {
    setBusy(action);
    try {
      const res = await fetch(`/api/admin/submissions/${sub.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        error?: string;
        detail?: string;
      };
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      toast.success(
        action === "apply"
          ? (j.detail ?? "已套用")
          : action === "ignore"
            ? "已忽略"
            : action === "resolve"
              ? "已標記完成"
              : "已復原",
      );
      startTransition(() => router.refresh());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      startTransition(() => router.refresh());
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="flex flex-col gap-2 px-3 py-2.5">
      <div className="flex items-start gap-2 text-sm">
        <div className="flex-1 min-w-0">
          <p className="font-medium truncate">
            {name ?? "(未提供姓名)"}
            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
              {FORM_TYPE_LABEL[sub.form_type]}
            </span>
          </p>
          <p className="text-xs text-muted-foreground truncate">
            {email ?? "(無 email)"}
          </p>
        </div>
        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
          {formatInTimeZone(
            new Date(sub.submitted_at ?? sub.received_at),
            TZ,
            "MM/dd HH:mm",
          )}
        </span>
      </div>
      <p className="text-xs">
        <span className="text-amber-300">
          {REVIEW_REASON_LABEL[reason] ?? reason}
        </span>
        {sub.review_detail && (
          <span className="text-muted-foreground"> · {sub.review_detail}</span>
        )}
      </p>
      <details className="text-[11px] text-muted-foreground">
        <summary className="cursor-pointer">原始內容</summary>
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
          {Object.entries(responses).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="truncate max-w-[10rem]">{k}</dt>
              <dd className="text-foreground/80 break-words">{v.join("、") || "—"}</dd>
            </div>
          ))}
        </dl>
      </details>
      <div className="flex gap-2">
        {isIgnored ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => act("reopen")}
            disabled={disabled || busy !== null}
          >
            復原
          </Button>
        ) : (
          <>
            {canApply && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => (reason === "duplicate_team" ? openReplace() : act("apply"))}
                disabled={disabled || busy !== null}
                className="flex-1"
              >
                {reason === "possible_duplicate"
                  ? "仍要新增"
                  : reason === "email_shared"
                    ? "照樣更新"
                    : reason === "duplicate_team"
                      ? "以新名單取代"
                      : "重新套用"}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => act("resolve")}
              disabled={disabled || busy !== null}
              className="flex-1"
            >
              已手動處理
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => act("ignore")}
              disabled={disabled || busy !== null}
              className="text-muted-foreground"
            >
              忽略
            </Button>
          </>
        )}
      </div>
      <ReplaceRosterDialog
        preview={replacePlan}
        onConfirm={confirmReplace}
        onClose={() => setReplacePlan(null)}
      />
    </li>
  );
}
