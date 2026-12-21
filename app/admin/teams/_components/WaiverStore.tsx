"use client";

import { createContext, useContext, useMemo } from "react";
import type { Waiver } from "@/lib/db/types";
import { signedAtOf, waiversByRegistration } from "@/lib/waivers";

/**
 * Waiver status for every registration on /admin/teams, derived from the
 * `waivers` table (D10) rather than stored on the registration.
 *
 * A context instead of props because three separate subtrees need it — the
 * roster tabs (who's eligible for 候補), each name popover (waiver details
 * and 解除配對), and the 未配對 list (who's still unsigned) — and the
 * registrations they render pass through SkillStore's `withSkill`, which
 * would drop any extra fields attached to them.
 */
interface WaiverStore {
  /** Earliest signature of a registration, or null if it hasn't signed. */
  signedAt: (registrationId: string) => string | null;
  /** Its matched, non-archived waivers, earliest first. */
  waiversOf: (registrationId: string) => Waiver[];
  adminName: (adminId: string | null) => string | null;
}

const WaiverStoreContext = createContext<WaiverStore | null>(null);

export function useWaiverStore(): WaiverStore {
  const store = useContext(WaiverStoreContext);
  if (!store) {
    throw new Error("useWaiverStore must be used inside <WaiverStoreProvider>");
  }
  return store;
}

export function WaiverStoreProvider({
  waivers,
  adminNames,
  children,
}: {
  waivers: Waiver[];
  adminNames: Record<string, string>;
  children: React.ReactNode;
}) {
  const store = useMemo<WaiverStore>(() => {
    const byReg = waiversByRegistration(waivers);
    return {
      signedAt: (id) => signedAtOf(byReg, id),
      waiversOf: (id) => byReg.get(id) ?? [],
      adminName: (id) => (id ? (adminNames[id] ?? null) : null),
    };
  }, [waivers, adminNames]);
  return (
    <WaiverStoreContext.Provider value={store}>{children}</WaiverStoreContext.Provider>
  );
}

export type WaiverAction =
  | { action: "match"; registration_id: string }
  | { action: "unmatch" }
  | { action: "archive" }
  | { action: "restore" };

/** POST an action to /api/admin/waiver/[id]; throws with the server's message. */
export async function postWaiverAction(id: string, body: WaiverAction) {
  const res = await fetch(`/api/admin/waiver/${id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(j.error ?? `HTTP ${res.status}`);
  }
}
