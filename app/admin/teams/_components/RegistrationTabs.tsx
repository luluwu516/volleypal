"use client";

import { useMemo, useState } from "react";
import type { Registration } from "@/lib/db/types";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { RosterList } from "./RosterList";
import { WaitlistTable } from "./WaitlistTable";
import { UnsignedList } from "./UnsignedList";
import { useWaiverStore } from "./WaiverStore";

/**
 * Splits registrations into two admin views:
 *   - active  → the current roster (RosterList, existing behaviour)
 *   - waitlist → both forms in but admin hasn't confirmed payment yet
 *     (WaitlistTable with checkbox + confirm per row)
 *
 * Registrations that lack a waiver can't be confirmed, so they aren't on the
 * waitlist; they're listed collapsed under it (UnsignedList) for reminding
 * and deleting duplicates. The 未配對 waiver section (outside the tabs)
 * handles the inverse case (waiver-in-hand but no registration). Waiver
 * status comes from the `waivers` table via WaiverStore (D10).
 */
export function RegistrationTabs({
  registrations,
}: {
  registrations: Registration[];
}) {
  const { signedAt } = useWaiverStore();
  const { active, waitlist, unsigned } = useMemo(() => {
    const active: Registration[] = [];
    const waitlist: Registration[] = [];
    const unsigned: Registration[] = [];
    for (const r of registrations) {
      if (r.is_active) active.push(r);
      else if (signedAt(r.id)) waitlist.push(r);
      else unsigned.push(r);
    }
    // Waitlist ordered by when the paperwork was complete: the LATER of the
    // registration and the waiver. Whoever finished both forms first comes
    // first, so registering early and signing weeks later doesn't jump the
    // queue (2026-12 decision).
    // Every waitlisted row has signed (filtered above), so signedAt is set.
    const key = (r: Registration) =>
      Math.max(new Date(r.created_at).getTime(), new Date(signedAt(r.id)!).getTime());
    waitlist.sort((a, b) => key(a) - key(b));
    unsigned.sort((a, b) => a.created_at.localeCompare(b.created_at));
    return { active, waitlist, unsigned };
  }, [registrations, signedAt]);

  const [tab, setTab] = useState<"active" | "waitlist">(
    // Bias initial tab toward the one that needs attention: if any waitlist
    // rows exist, open there. Otherwise show the roster.
    waitlist.length > 0 && active.length === 0 ? "waitlist" : "active",
  );

  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v as "active" | "waitlist")}>
      <TabsList className="w-full">
        <TabsTrigger value="active" className="flex-1">
          球員列表 ({active.length})
        </TabsTrigger>
        <TabsTrigger value="waitlist" className="flex-1">
          候補 ({waitlist.length})
        </TabsTrigger>
      </TabsList>
      <TabsContent value="active">
        <RosterList registrations={active} />
      </TabsContent>
      <TabsContent value="waitlist">
        <WaitlistTable waitlist={waitlist} />
        <UnsignedList registrations={unsigned} />
      </TabsContent>
    </Tabs>
  );
}
