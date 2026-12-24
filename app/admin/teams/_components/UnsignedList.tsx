"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatInTimeZone } from "date-fns-tz";
import { Trash2 } from "lucide-react";
import type { Registration } from "@/lib/db/types";
import { displayName } from "@/lib/format/name";
import { DeleteRegistrationDialog } from "./DeleteRegistrationDialog";

const TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";

/**
 * Registrations with no signed waiver yet. They can't be confirmed, so they
 * aren't on the waitlist; listed here (collapsed) so the organizer can remind
 * them by email, and delete a duplicate or abandoned one — before this they
 * were on no list at all and only SQL could remove them.
 */
export function UnsignedList({ registrations }: { registrations: Registration[] }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [pendingDelete, setPendingDelete] = useState<Registration | null>(null);
  if (registrations.length === 0) return null;

  return (
    <>
      <details className="mt-3 text-xs">
        <summary className="cursor-pointer text-muted-foreground">
          尚未簽 waiver（{registrations.length}）
        </summary>
        <ul className="mt-1.5 flex flex-col divide-y divide-border/40 rounded-lg border border-border/40">
          {registrations.map((r) => (
            <li key={r.id} className="flex items-center gap-2 px-3 py-2">
              <div className="flex-1 min-w-0">
                <p className="font-medium text-sm truncate">{displayName(r)}</p>
                <p className="text-muted-foreground truncate">
                  {r.email ?? "（沒有 email）"}
                </p>
              </div>
              <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                {formatInTimeZone(new Date(r.created_at), TZ, "MM/dd HH:mm")}
              </span>
              <button
                type="button"
                onClick={() => setPendingDelete(r)}
                className="shrink-0 size-9 -m-1 grid place-items-center rounded text-muted-foreground hover:bg-white/10 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                aria-label={`刪除 ${displayName(r)} 的報名`}
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          已報名但還沒有簽 waiver，簽好之後會移到候補。可以用 email 提醒他們；重複或放棄的報名可以刪除。
        </p>
      </details>
      <DeleteRegistrationDialog
        target={pendingDelete}
        onClose={() => setPendingDelete(null)}
        onDeleted={() => {
          setPendingDelete(null);
          startTransition(() => router.refresh());
        }}
      />
    </>
  );
}
