"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, ChevronDown, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import type { GenderType, Registration } from "@/lib/db/types";
import { displayName } from "@/lib/format/name";
import { confirmIssue, teamCardFlags, teamWaiverProgress } from "@/lib/teamReview";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PinConfirmDialog } from "@/components/admin/PinConfirmDialog";
import { useWaiverStore } from "./WaiverStore";
import { WaiverDetail } from "./RegistrationNameCell";
import {
  clientSnapshot,
  postRosterAction,
  type ReviewSettings,
  type ReviewTeam,
  type RosterBody,
} from "./teamReviewClient";

/**
 * One team in team mode's review (D7): payment confirmation for the whole
 * team, its waiver count, and the roster, which only admins edit.
 *
 * Amber marks what needs a look but blocks nothing at this point: a roster
 * below the lower bound (a player dropped out and the captain is still
 * looking), unsigned waivers (remind only — D7), a foreigner added after
 * confirming (2026-12 decision: remind, don't block).
 */
export function TeamReviewCard({
  t,
  all,
  settings,
}: {
  t: ReviewTeam;
  all: ReviewTeam[];
  settings: ReviewSettings;
}) {
  const router = useRouter();
  const { signedAt } = useWaiverStore();
  // Held until the refresh after an action lands: a second tap before then
  // would send the old roster as `expected` and get a confusing 409.
  const [pending, startTransition] = useTransition();
  const [busyRequest, setBusy] = useState(false);
  const busy = busyRequest || pending;
  const [showUnsigned, setShowUnsigned] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState(t.team.name);
  const [adding, setAdding] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<Registration | null>(null);
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  const { team, roster } = t;
  const confirmed = team.confirmed_at !== null;
  const foreign = roster.filter((r) => !r.is_taiwanese).length;
  const waiver = teamWaiverProgress(
    roster.map((r) => r.id),
    new Set(roster.filter((r) => signedAt(r.id)).map((r) => r.id)),
  );
  const flags = teamCardFlags({
    size: roster.length,
    min: settings.min,
    max: settings.max,
    foreign,
    scope: settings.scope,
    maxForeign: settings.maxForeign,
    signed: waiver.signed,
  });
  const blocked = confirmed ? null : confirmIssue(clientSnapshot(t, all, settings));
  const full = roster.length >= settings.max;
  const amber = flags.sizeIssue !== null || flags.foreignWarning !== null;

  async function act(body: RosterBody, done: string): Promise<boolean> {
    setBusy(true);
    try {
      const res = await postRosterAction(t, body);
      toast.success(
        res.waiversLinked ? `${done}，並自動配對 ${res.waiversLinked} 份 waiver` : done,
      );
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
      // On failure too: a 409 means another phone changed the team, and the
      // fresh state is what the admin needs to see.
      startTransition(() => router.refresh());
    }
  }

  return (
    <Card className={`gap-2 py-3 ${amber ? "border-amber-500/60" : ""}`}>
      <CardHeader className="pb-0 gap-1">
        {renaming ? (
          <form
            className="flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act({ action: "rename", name: newName }, "已改隊名")) setRenaming(false);
            }}
          >
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="h-8"
              aria-label="隊名"
              autoFocus
            />
            <Button size="sm" type="submit" disabled={busy || !newName.trim()}>
              儲存
            </Button>
            <Button
              size="sm"
              type="button"
              variant="ghost"
              onClick={() => {
                setRenaming(false);
                setNewName(team.name);
              }}
            >
              取消
            </Button>
          </form>
        ) : (
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-semibold truncate">{team.name}</span>
            <button
              type="button"
              aria-label="改隊名"
              onClick={() => setRenaming(true)}
              disabled={busy}
              className="shrink-0 text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              <Pencil className="size-3.5" />
            </button>
            {confirmed ? (
              <span className="ml-auto shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[11px] text-emerald-300">
                已確認
              </span>
            ) : (
              <span className="ml-auto shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                未確認
              </span>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span>
            隊長 {roster.find((r) => r.id === team.captain_registration_id)?.name ?? "—"}
          </span>
          <span className={flags.sizeIssue ? "text-amber-400" : ""}>
            {roster.length} 人（{settings.min}–{settings.max}）
          </span>
          <span className={flags.foreignWarning ? "text-amber-400" : ""}>非台灣 {foreign}</span>
          <button
            type="button"
            onClick={() => setShowUnsigned((v) => !v)}
            className={`inline-flex items-center gap-0.5 rounded px-1 -mx-1 hover:bg-white/5 ${flags.waiverIncomplete ? "text-amber-400" : "text-emerald-400"}`}
            aria-expanded={showUnsigned}
          >
            waiver {waiver.signed}/{waiver.total}
            <ChevronDown className={`size-3 transition-transform ${showUnsigned ? "rotate-180" : ""}`} />
          </button>
        </div>
        {flags.sizeIssue && <p className="text-xs text-amber-400">{flags.sizeIssue}</p>}
        {flags.foreignWarning && <p className="text-xs text-amber-400">{flags.foreignWarning}</p>}
        {showUnsigned && (
          <p className="text-xs text-muted-foreground">
            {waiver.unsigned.length === 0
              ? "全隊都簽了 waiver"
              : `還沒簽：${roster
                  .filter((r) => waiver.unsigned.includes(r.id))
                  .map((r) => r.name)
                  .join("、")}`}
          </p>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <ul className="flex flex-col">
          {roster.map((r) => (
            <MemberRow
              key={r.id}
              r={r}
              isCaptain={r.id === team.captain_registration_id}
              signed={Boolean(signedAt(r.id))}
              disabled={busy}
              onCaptain={() => act({ action: "set_captain", registration_id: r.id }, `隊長改為 ${r.name}`)}
              onRemove={() => setRemoveTarget(r)}
            />
          ))}
        </ul>

        {adding ? (
          <AddMemberForm
            busy={busy}
            onCancel={() => setAdding(false)}
            onSubmit={async (member) => {
              if (await act({ action: "add_member", member }, `已新增 ${member.name}`)) {
                setAdding(false);
              }
            }}
          />
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAdding(true)}
            disabled={busy || full}
            className="self-start"
          >
            <Plus className="size-4" />
            {full ? `已達上限 ${settings.max} 人` : "新增隊員"}
          </Button>
        )}

        <div className="flex flex-col gap-1.5 border-t border-border/40 pt-2">
          {confirmed ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => act({ action: "unconfirm" }, `已取消確認「${team.name}」`)}
              disabled={busy}
            >
              <Undo2 className="size-4" />
              取消確認
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                onClick={() =>
                  act({ action: "confirm" }, `已確認「${team.name}」，${roster.length} 人進入正式名單`)
                }
                disabled={busy || blocked !== null}
              >
                <Check className="size-4" />
                確認付款
              </Button>
              {blocked && <p className="text-xs text-amber-400">不能確認：{blocked}</p>}
            </>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setWithdrawOpen(true)}
            disabled={busy}
            className="self-end h-7 text-xs text-muted-foreground hover:text-red-300"
          >
            <Trash2 className="size-3.5" />
            刪除隊伍
          </Button>
        </div>
      </CardContent>

      <Dialog open={removeTarget !== null} onOpenChange={(o) => !o && setRemoveTarget(null)}>
        <DialogContent showCloseButton={false}>
          <DialogTitle>把 {removeTarget?.name} 移出「{team.name}」？</DialogTitle>
          <DialogDescription>
            會刪除他的報名；他的 waiver 不會刪除，改回未配對。之後可以重新新增，再把 waiver 配回來。
            {roster.length - 1 < settings.min &&
              ` 移除後只剩 ${roster.length - 1} 人，少於下限 ${settings.min} 人，隊伍會標成琥珀色。`}
          </DialogDescription>
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setRemoveTarget(null)} disabled={busy}>
              取消
            </Button>
            <Button
              variant="destructive"
              className="flex-1"
              disabled={busy}
              onClick={async () => {
                const r = removeTarget;
                if (!r) return;
                if (await act({ action: "remove_member", registration_id: r.id }, `已移除 ${r.name}`)) {
                  setRemoveTarget(null);
                }
              }}
            >
              移除
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <PinConfirmDialog
        open={withdrawOpen}
        title={`刪除「${team.name}」？`}
        description={`會刪除全隊 ${roster.length} 人的報名，無法復原。他們的 waiver 不會刪除，改回未配對。只是還沒付款的話，不用刪除，未確認的隊伍不會排進賽程。輸入你的 PIN 確認。`}
        confirmLabel="刪除隊伍"
        onClose={() => setWithdrawOpen(false)}
        onConfirm={async (pin) => {
          await postRosterAction(t, { action: "withdraw", pin });
          toast.success(`已刪除「${team.name}」`);
          setWithdrawOpen(false);
          startTransition(() => router.refresh());
        }}
      />
    </Card>
  );
}

function MemberRow({
  r,
  isCaptain,
  signed,
  disabled,
  onCaptain,
  onRemove,
}: {
  r: Registration;
  isCaptain: boolean;
  signed: boolean;
  disabled: boolean;
  onCaptain: () => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { waiversOf } = useWaiverStore();
  return (
    <li className="flex items-center gap-2 text-sm border-t border-border/40 first:border-t-0 py-1.5 min-w-0">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="font-medium truncate text-left rounded px-1 -mx-1 hover:bg-white/5"
          >
            {displayName(r)}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-3 flex flex-col gap-2">
          <div className="text-sm">
            <p className="font-semibold">{r.name}</p>
            <p className="text-xs text-muted-foreground truncate">{r.email ?? "(無 email)"}</p>
            {r.phone && <p className="text-xs text-muted-foreground">{r.phone}</p>}
            <p className="text-xs text-muted-foreground">
              {r.is_taiwanese ? "台灣" : "非台灣"} · {signed ? "已簽 waiver" : "未簽 waiver"}
            </p>
          </div>
          {waiversOf(r.id).map((w) => (
            <WaiverDetail key={w.id} waiver={w} registration={r} />
          ))}
          {!isCaptain && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                className="flex-1"
                disabled={disabled}
                onClick={() => {
                  setOpen(false);
                  onCaptain();
                }}
              >
                設為隊長
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="flex-1 text-red-400 border-red-500/30 hover:bg-red-500/10"
                disabled={disabled}
                onClick={() => {
                  setOpen(false);
                  onRemove();
                }}
              >
                移除
              </Button>
            </div>
          )}
          {isCaptain && (
            <p className="text-xs text-muted-foreground">要移除隊長，先把隊長換成別人。</p>
          )}
        </PopoverContent>
      </Popover>
      {isCaptain && (
        <span className="shrink-0 rounded bg-primary/20 px-1 text-[10px] text-brand-soft">隊長</span>
      )}
      {!r.is_taiwanese && (
        <span className="shrink-0 rounded bg-sky-500/20 px-1 text-[10px] text-sky-200">非台灣</span>
      )}
      {!signed && (
        <span className="shrink-0 rounded bg-amber-500/20 px-1 text-[10px] text-amber-200">未簽</span>
      )}
      <span className="ml-auto truncate text-xs text-muted-foreground">{r.email}</span>
    </li>
  );
}

const SELECT_CLASS =
  "h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm dark:bg-input/30";

function AddMemberForm({
  busy,
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  onSubmit: (m: {
    name: string;
    email: string;
    phone: string | null;
    gender: GenderType | null;
    is_taiwanese: boolean;
  }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [gender, setGender] = useState<GenderType | "">("");
  const [taiwanese, setTaiwanese] = useState(true);
  return (
    <form
      className="flex flex-col gap-2 rounded-md border border-border/60 p-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim() || null,
          gender: gender || null,
          is_taiwanese: taiwanese,
        });
      }}
    >
      <p className="text-xs font-semibold">新增隊員</p>
      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2">
          <Label htmlFor="am-name" className="text-xs">姓名</Label>
          <Input id="am-name" value={name} onChange={(e) => setName(e.target.value)} className="h-9" required />
        </div>
        <div className="col-span-2">
          <Label htmlFor="am-email" className="text-xs">Email</Label>
          <Input
            id="am-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-9"
            required
          />
        </div>
        <div className="col-span-2">
          <Label htmlFor="am-phone" className="text-xs">電話（選填）</Label>
          <Input id="am-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="h-9" />
        </div>
        <div>
          <Label htmlFor="am-gender" className="text-xs">性別</Label>
          <select
            id="am-gender"
            className={SELECT_CLASS}
            value={gender}
            onChange={(e) => setGender(e.target.value as GenderType | "")}
          >
            <option value="">未填</option>
            <option value="male">男</option>
            <option value="female">女</option>
            <option value="other">其他</option>
          </select>
        </div>
        <div>
          <Label htmlFor="am-tw" className="text-xs">國籍</Label>
          <select
            id="am-tw"
            className={SELECT_CLASS}
            value={taiwanese ? "tw" : "other"}
            onChange={(e) => setTaiwanese(e.target.value === "tw")}
          >
            <option value="tw">台灣</option>
            <option value="other">非台灣</option>
          </select>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        有同 email 的未配對 waiver 會自動配對。已確認的隊伍新增的人直接算正式名單。
      </p>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" className="flex-1" onClick={onCancel} disabled={busy}>
          取消
        </Button>
        <Button type="submit" size="sm" className="flex-1" disabled={busy || !name.trim() || !email.trim()}>
          新增
        </Button>
      </div>
    </form>
  );
}
