"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { formatInTimeZone } from "date-fns-tz";
import type { Registration, Waiver } from "@/lib/db/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { postWaiverAction, useWaiverStore, type WaiverAction } from "./WaiverStore";

const TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";

/**
 * Unmatched waivers (D10) — signatures whose email didn't match any
 * registration. Admin either matches one to a registration (name typo, a
 * different email on each form, waiver signed before registering…) or
 * ignores it if it's spam / a mis-submit.
 *
 * Nothing here is destructive: ignoring archives the row (復原 brings it
 * back), and a wrong match is undone from the player's name popover with
 * 解除配對. v1 asked for a PIN to delete, because deleting destroyed the
 * only record of the signature; archiving doesn't, so the PIN is gone.
 *
 * The section only renders when there's something in it.
 */
export function PendingWaiverList({
  open,
  archived,
  registrations,
  teamNameOf = {},
  disabled = false,
}: {
  open: Waiver[];
  archived: Waiver[];
  registrations: Registration[];
  /** Team mode: registration id → team name, shown with each candidate. */
  teamNameOf?: Record<string, string>;
  disabled?: boolean;
}) {
  if (open.length === 0 && archived.length === 0) return null;

  return (
    <section>
      {open.length > 0 && (
        <>
          <h2 className="text-xs font-semibold mb-2 text-muted-foreground uppercase tracking-wider">
            未配對 waiver ({open.length})
          </h2>
          <ul className="flex flex-col divide-y divide-border/40 rounded-lg border border-amber-500/40 bg-amber-500/5">
            {open.map((w) => (
              <WaiverRow
                key={w.id}
                waiver={w}
                registrations={registrations}
                teamNameOf={teamNameOf}
                disabled={disabled}
              />
            ))}
          </ul>
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            找不到對應報名 (email 不符 / 尚未報名)。配對後 waiver 會計入該球員；配錯可以在球員名字裡解除配對。
          </p>
        </>
      )}
      {archived.length > 0 && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            已忽略的 waiver {archived.length} 筆
          </summary>
          <ul className="mt-1.5 flex flex-col divide-y divide-border/40 rounded-lg border border-border/40">
            {archived.map((w) => (
              <WaiverRow
                key={w.id}
                waiver={w}
                registrations={registrations}
                teamNameOf={teamNameOf}
                disabled={disabled}
              />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function WaiverRow({
  waiver,
  registrations,
  teamNameOf,
  disabled,
}: {
  waiver: Waiver;
  registrations: Registration[];
  teamNameOf: Record<string, string>;
  disabled: boolean;
}) {
  const router = useRouter();
  const { signedAt } = useWaiverStore();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();
  const isArchived = waiver.archived_at !== null;

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Only players still missing a waiver: someone who has one doesn't need
    // a second, and offering them makes a mis-tap likelier.
    const unsigned = registrations.filter((r) => !signedAt(r.id));
    if (!q) return unsigned.slice(0, 20);
    return unsigned
      .filter((r) => {
        const email = (r.email ?? "").toLowerCase();
        const name = r.name.toLowerCase();
        const preferred = (r.preferred_name ?? "").toLowerCase();
        const team = (teamNameOf[r.id] ?? "").toLowerCase();
        // Match against legal name, nickname, and email — admin might type
        // "Alex" (nickname) or "Wang" (legal) for the same person — and, in
        // team mode, the team name.
        return email.includes(q) || name.includes(q) || preferred.includes(q) || team.includes(q);
      })
      .slice(0, 20);
  }, [query, registrations, signedAt, teamNameOf]);

  async function act(body: WaiverAction, done: string) {
    setBusy(true);
    try {
      await postWaiverAction(waiver.id, body);
      toast.success(done);
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      // On failure too: a 409 means someone else changed the row, and the
      // fresh state is what the admin needs to see.
      startTransition(() => router.refresh());
    }
  }

  return (
    <li className="flex flex-col gap-2 px-3 py-2.5">
      <div className="flex items-center gap-2 text-sm">
        <div className="flex-1 min-w-0">
          <p className="font-medium truncate">{waiver.name ?? "(未提供姓名)"}</p>
          <p className="text-xs text-muted-foreground truncate">
            {waiver.email ?? "(無 email)"}
          </p>
        </div>
        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
          {formatInTimeZone(new Date(waiver.signed_at), TZ, "MM/dd HH:mm")}
        </span>
      </div>
      <div className="flex gap-2">
        {isArchived ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => act({ action: "restore" }, "已復原")}
            disabled={disabled || busy}
          >
            復原
          </Button>
        ) : (
          <>
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled || busy}
                  className="flex-1"
                >
                  配對到…
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className="w-72 max-h-80 overflow-y-auto p-2"
              >
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜尋姓名或 email"
                  className="mb-2 h-8"
                  autoFocus
                />
                {candidates.length === 0 ? (
                  <p className="text-xs text-muted-foreground px-1 py-2">
                    無符合的未簽署 waiver 報名者
                  </p>
                ) : (
                  <ul className="flex flex-col">
                    {candidates.map((c) => {
                      const preferred = c.preferred_name?.trim();
                      const showPreferred = preferred && preferred !== c.name;
                      // Legal `name` is the string players sign onto the
                      // waiver, so it's what admin visually cross-checks
                      // here. Preferred name is a secondary annotation to
                      // recognise the same person by their day-to-day handle.
                      return (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() =>
                              act(
                                { action: "match", registration_id: c.id },
                                `已配對到 ${c.name}`,
                              )
                            }
                            disabled={busy}
                            className="w-full text-left rounded px-2 py-1.5 hover:bg-white/5 disabled:opacity-50"
                          >
                            <p className="text-sm font-medium truncate">
                              {c.name}
                              {showPreferred && (
                                <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                  · {preferred}
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground truncate">
                              {c.email ?? "(無 email)"}
                              {teamNameOf[c.id] && ` · ${teamNameOf[c.id]}`}
                            </p>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </PopoverContent>
            </Popover>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => act({ action: "archive" }, "已忽略，可在下方復原")}
              disabled={disabled || busy}
              className="text-muted-foreground"
            >
              忽略
            </Button>
          </>
        )}
      </div>
    </li>
  );
}
