"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { NotificationBell } from "@/components/NotificationBell";

/**
 * Sticky top bar. One row, one job: identify the current view and expose the
 * global announcement bell.
 *
 * Every page carries the cup's logo and name (D25), so a phone that has the
 * app open shows which cup it is serving this season. Home shows them alone
 * (long-press admin login stays on the Hero in the body, unchanged); every
 * other page puts the cup name in small type above its own line. Without
 * an uploaded logo the VolleyPal one stands in.
 *
 * Tab-level pages (Ranking, Live, Admin landing) show
 * their h1 here so the page body can drop it. Drill-down pages get a Back
 * link scoped to their parent — public pages back to `/`, admin pages back
 * to `/admin`, with per-route overrides where the parent isn't the landing
 * (e.g. `/admin/score/[matchId]` → `/admin/score`).
 */

type HeaderConfig =
  | { kind: "app" }
  | { kind: "title"; title: string }
  | { kind: "back"; href: string; label: string };

const ROUTES: Array<{ match: (p: string) => boolean; config: HeaderConfig }> = [
  { match: (p) => p === "/", config: { kind: "app" } },
  {
    match: (p) => p.startsWith("/ranking"),
    config: { kind: "title", title: "賽程 & 戰績" },
  },
  {
    match: (p) => p.startsWith("/live"),
    config: { kind: "title", title: "即時比分" },
  },
  {
    match: (p) => p === "/teams",
    config: { kind: "back", href: "/", label: "首頁" },
  },
  {
    match: (p) => p === "/admin",
    config: { kind: "title", title: "Admin" },
  },
  {
    match: (p) => p === "/admin/login",
    config: { kind: "title", title: "登入" },
  },
  {
    // /admin/score/[matchId] → back to score list, not admin landing.
    match: (p) => /^\/admin\/score\/[^/]+$/.test(p),
    config: { kind: "back", href: "/admin/score", label: "挑場比賽" },
  },
  {
    match: (p) => p.startsWith("/admin/"),
    config: { kind: "back", href: "/admin", label: "Admin" },
  },
];

// Fallback for any public route not enumerated above: back to home.
const DEFAULT: HeaderConfig = { kind: "back", href: "/", label: "首頁" };

function resolveConfig(pathname: string): HeaderConfig {
  return ROUTES.find((r) => r.match(pathname))?.config ?? DEFAULT;
}

interface Props {
  /** The tournament's name; null before one exists. */
  cupName: string | null;
  /** /api/logo?v=…, or null when no logo was uploaded. */
  logoSrc: string | null;
}

export function AppHeader({ cupName, logoSrc }: Props) {
  const pathname = usePathname() || "/";
  const config = resolveConfig(pathname);
  const name = cupName || "VolleyPal";
  const logo = (
    <Image
      // Same-origin and already sized; skip the optimizer so a new upload
      // shows as soon as the versioned URL changes.
      src={logoSrc ?? "/logo.png"}
      alt=""
      width={28}
      height={28}
      unoptimized
      priority
      className="size-7 shrink-0 rounded object-contain"
    />
  );
  return (
    <header
      // Sticky (not fixed) so the header participates in normal document
      // flow — content below starts *below* the header without needing a
      // manual padding-top. Banners in AnnouncementCenter still need an
      // explicit offset because they're position:fixed.
      className="sticky top-0 z-40 border-b border-border/40 bg-background/70 backdrop-blur-md backdrop-saturate-150"
      style={{ paddingTop: "env(safe-area-inset-top)" }}
    >
      <div
        className="mx-auto flex w-full max-w-md items-center justify-between gap-2 h-12"
        style={{
          paddingLeft: "max(1rem, env(safe-area-inset-left))",
          paddingRight: "max(0.5rem, env(safe-area-inset-right))",
        }}
      >
        <div className="min-w-0 flex-1">
          {config.kind === "app" && (
            <div className="flex items-center gap-2 min-w-0">
              {logo}
              <span className="text-base font-semibold tracking-tight truncate">{name}</span>
            </div>
          )}
          {config.kind === "title" && (
            <div className="flex items-center gap-2 min-w-0">
              {logo}
              <div className="flex min-w-0 flex-col leading-tight">
                <span className="text-[11px] text-muted-foreground truncate">{name}</span>
                <h1 className="text-sm font-semibold tracking-tight truncate">{config.title}</h1>
              </div>
            </div>
          )}
          {config.kind === "back" && (
            // The whole block is the back link: two short lines alone would
            // be too small a tap target.
            <Link
              href={config.href}
              className="flex items-center gap-2 min-w-0 -ml-1 px-1 py-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              {logo}
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="text-[11px] text-muted-foreground truncate">{name}</span>
                <span className="inline-flex items-center gap-0.5 text-sm text-muted-foreground hover:text-foreground">
                  <ChevronLeft className="size-4 shrink-0 -ml-1" />
                  <span className="truncate">{config.label}</span>
                </span>
              </span>
            </Link>
          )}
        </div>
        <div className="shrink-0">
          <NotificationBell />
        </div>
      </div>
    </header>
  );
}
