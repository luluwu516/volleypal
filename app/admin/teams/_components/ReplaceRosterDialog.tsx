"use client";

import { formatInTimeZone } from "date-fns-tz";
import { PinConfirmDialog } from "@/components/admin/PinConfirmDialog";
import type { ReplacementPlan } from "@/lib/forms/teamForm";

/** What POST action=preview returns (lib/forms/process previewTeamReplacement). */
export interface ReplacePreview extends ReplacementPlan {
  ok: true;
  teamId: string | null;
  teamName: string | null;
  confirmed: boolean;
  waiversUnmatched: number;
  /** Set when this roster was sent before the team's current one. */
  older: { submittedAt: string; currentSubmittedAt: string } | null;
}

const TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";
const when = (iso: string) => formatInTimeZone(new Date(iso), TZ, "yyyy/MM/dd HH:mm");

/**
 * 以新名單取代 (D7), behind a PIN: members only on the old roster have their
 * registrations deleted, which can't be undone. The admin sees exactly who
 * is kept, added and removed — matched by email, worked out by the same
 * database function that does the replace — before typing the PIN; the
 * server refuses if the list has changed by then.
 */
export function ReplaceRosterDialog({
  preview,
  onConfirm,
  onClose,
}: {
  preview: ReplacePreview | null;
  onConfirm: (pin: string) => Promise<void>;
  onClose: () => void;
}) {
  const p = preview;
  return (
    <PinConfirmDialog
      open={p !== null}
      title="以新名單取代"
      description={
        p?.teamId
          ? `用這份名單取代「${p.teamName}」目前的名單（依 email 對應）。被移除的隊員，報名會被刪除，無法復原。`
          : "原本那支隊伍已經不在了，會用這份名單建立一支新隊伍。"
      }
      confirmLabel="確認取代"
      busyLabel="取代中…"
      onConfirm={onConfirm}
      onClose={onClose}
    >
      {p && (
        <div className="flex flex-col gap-2 text-sm max-h-[45vh] overflow-y-auto">
          {p.older && (
            // A missed row brought in late: replacing would roll the team
            // back to the roster it had before the captain resubmitted.
            <p className="rounded-md border border-amber-500/50 bg-amber-500/10 px-2.5 py-2 text-xs font-semibold text-amber-200">
              ⚠ 這份名單比目前的隊伍名單舊（送出時間 {when(p.older.submittedAt)}，目前名單{" "}
              {when(p.older.currentSubmittedAt)}）。取代會把隊伍改回舊名單。
            </p>
          )}
          <PlanList
            title={`保留 ${p.kept.length} 人`}
            hint="報名和 waiver 配對不變，姓名、性別、國籍改成新填的"
            tone="text-foreground"
            rows={p.kept.map((m) => ({
              email: m.email,
              label: m.oldName === m.name ? m.name : `${m.oldName} → ${m.name}`,
            }))}
          />
          <PlanList
            title={`新增 ${p.added.length} 人`}
            tone="text-emerald-300"
            rows={p.added.map((m) => ({ email: m.email, label: m.name }))}
          />
          <PlanList
            title={`移除 ${p.removed.length} 人`}
            hint={
              p.removed.length > 0
                ? `報名會被刪除${p.waiversUnmatched ? `，${p.waiversUnmatched} 份 waiver 改回未配對（不刪除）` : ""}`
                : undefined
            }
            tone="text-red-300"
            rows={p.removed.map((m) => ({ email: m.email, label: m.name }))}
          />
          {p.confirmed && (
            <p className="text-xs text-muted-foreground">
              這隊已確認付款：確認狀態保留，新增的隊員直接列入正式名單。
            </p>
          )}
        </div>
      )}
    </PinConfirmDialog>
  );
}

function PlanList({
  title,
  hint,
  tone,
  rows,
}: {
  title: string;
  hint?: string;
  tone: string;
  rows: { email: string; label: string }[];
}) {
  return (
    <section>
      <h3 className={`text-xs font-semibold ${tone}`}>{title}</h3>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
      {rows.length > 0 && (
        <ul className="mt-1 flex flex-col gap-0.5">
          {rows.map((r) => (
            <li key={r.email} className="flex justify-between gap-2 min-w-0">
              <span className={`truncate ${tone}`}>{r.label}</span>
              <span className="truncate text-xs text-muted-foreground">{r.email || "（無 email）"}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
