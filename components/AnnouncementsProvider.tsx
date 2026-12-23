"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { AnnouncementItem } from "@/lib/db/types";
import { pollWhileVisible } from "@/lib/pollWhileVisible";

const STORAGE_KEY = "volleypal-dismissed-announcements";
const STORAGE_EVENT = "volleypal:dismissed-changed";
// 10 s poll; /api/announcements is CDN-cached for 3 s, so an emergency
// broadcast reaches every open page within about 13 s (accepted by the
// organizers). The budget is the free plans, counted per month: Vercel Hobby
// allows 1M function invocations and 1M CDN requests (cache hits count),
// Supabase Free 5 GB of egress. At the old 5 s, uncached and never paused,
// 100 phones made ~576k requests in an 8 h match day from this poll alone,
// each one two database queries. Now the CDN cache holds the database to
// about one round per 3 s whatever the crowd, and pollWhileVisible stops
// phones that are locked or in the background from counting at all.
const POLL_MS = 10_000;
const EMPTY_DISMISSED = new Set<string>();

const subscribeNoop = () => () => {};
const getHydratedServer = () => false;
const getHydratedClient = () => true;

function readDismissedRaw(): string {
  if (typeof window === "undefined") return "";
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function parseDismissed(raw: string): Set<string> {
  if (!raw) return EMPTY_DISMISSED;
  try {
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return EMPTY_DISMISSED;
  }
}

function writeDismissed(ids: Set<string>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
    window.dispatchEvent(new Event(STORAGE_EVENT));
  } catch {
    // localStorage unavailable (private mode) — skip persistence
  }
}

function subscribeDismissed(onChange: () => void) {
  window.addEventListener(STORAGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(STORAGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function isExpired(a: AnnouncementItem): boolean {
  return Boolean(a.expires_at && new Date(a.expires_at).getTime() <= Date.now());
}

interface AnnouncementsContextValue {
  items: AnnouncementItem[];
  /** A match is live right now (the bottom nav's dot), from the same poll. */
  hasLive: boolean;
  dismissed: Set<string>;
  unreadCount: number;
  /** True after 2+ consecutive poll failures. UI can flag that displayed
   *  data may be behind. */
  stale: boolean;
  dismiss: (id: string) => void;
  markAllRead: () => void;
  isDismissed: (id: string) => boolean;
}

const AnnouncementsContext = createContext<AnnouncementsContextValue | null>(
  null,
);

interface ProviderProps {
  initial: AnnouncementItem[];
  children: ReactNode;
}

/**
 * Single source of truth for announcement data + dismissed state.
 * - Polls /api/announcements every 10 s while the page is visible.
 * - dismissed IDs live in localStorage, synced across the component tree via
 *   useSyncExternalStore so AnnouncementCenter and NotificationBell stay in lock-step.
 */
export function AnnouncementsProvider({ initial, children }: ProviderProps) {
  const [items, setItems] = useState<AnnouncementItem[]>(initial);
  const [hasLive, setHasLive] = useState(false);
  const [stale, setStale] = useState(false);
  // useSyncExternalStore's server snapshot for `dismissedRaw` is "" because
  // localStorage isn't reachable at SSR, so the first client render before
  // hydration treats the dismissed set as empty. Without this gate, any
  // already-read urgent announcement flashes as a modal for one frame before
  // localStorage kicks in. We piggyback on useSyncExternalStore's own SSR
  // handling (server → false, client → true) to defer render past hydration.
  const hydrated = useSyncExternalStore(
    subscribeNoop,
    getHydratedClient,
    getHydratedServer,
  );

  const dismissedRaw = useSyncExternalStore(
    subscribeDismissed,
    readDismissedRaw,
    () => "",
  );
  const dismissed = hydrated ? parseDismissed(dismissedRaw) : EMPTY_DISMISSED;

  useEffect(() => {
    let cancelled = false;
    let failCount = 0;
    // Runs once on mount too: the live dot isn't in the server render.
    const stop = pollWhileVisible(async () => {
      try {
        const res = await fetch("/api/announcements", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          announcements: AnnouncementItem[];
          hasLive?: boolean;
        };
        if (cancelled) return POLL_MS;
        setItems(data.announcements ?? []);
        setHasLive(Boolean(data.hasLive));
        setStale(false);
        failCount = 0;
      } catch {
        // Keep last-good items on screen; flag stale after two failures so
        // one blip doesn't nag the user, but a real outage becomes visible.
        failCount++;
        if (!cancelled && failCount >= 2) setStale(true);
      }
      return POLL_MS;
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  const dismiss = useCallback((id: string) => {
    const next = new Set(parseDismissed(readDismissedRaw()));
    next.add(id);
    writeDismissed(next);
  }, []);

  const markAllRead = useCallback(() => {
    const next = new Set(parseDismissed(readDismissedRaw()));
    for (const a of items) {
      if (!isExpired(a)) next.add(a.id);
    }
    writeDismissed(next);
  }, [items]);

  const visibleItems = hydrated ? items.filter((a) => !isExpired(a)) : [];
  const unreadCount = visibleItems.filter((a) => !dismissed.has(a.id)).length;

  return (
    <AnnouncementsContext.Provider
      value={{
        items: visibleItems,
        hasLive,
        dismissed,
        unreadCount,
        stale,
        dismiss,
        markAllRead,
        isDismissed: (id) => dismissed.has(id),
      }}
    >
      {children}
    </AnnouncementsContext.Provider>
  );
}

export function useAnnouncements(): AnnouncementsContextValue {
  const ctx = useContext(AnnouncementsContext);
  if (!ctx) {
    throw new Error(
      "useAnnouncements must be used within AnnouncementsProvider",
    );
  }
  return ctx;
}
