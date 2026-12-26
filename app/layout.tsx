import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { AppHeader } from "@/components/nav/AppHeader";
import { BottomNav } from "@/components/nav/BottomNav";
import { getAdminSession } from "@/lib/auth/getSession";
import { Toaster } from "@/components/ui/sonner";
import { RegisterServiceWorker } from "@/components/RegisterServiceWorker";
import { AnnouncementCenter } from "@/components/AnnouncementCenter";
import { AnnouncementsProvider } from "@/components/AnnouncementsProvider";
import {
  getCurrentTournament,
  getLogoVersion,
  listAnnouncements,
} from "@/lib/db/repository";
import type { AnnouncementItem } from "@/lib/db/types";
import { cache } from "react";
import { themeOf, themeStyle } from "@/lib/theme";
import { OG_SIZE, ogImageSrc, siteUrl } from "@/lib/ogImage";
import { isMatchDay } from "@/lib/matchDay";

const APP_TZ = process.env.NEXT_PUBLIC_APP_TZ || "America/Los_Angeles";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// One read per request, shared by the metadata, viewport and layout.
const currentTournament = cache(async () => {
  try {
    return await getCurrentTournament();
  } catch {
    return null; // DB unavailable — default branding
  }
});

const currentLogoVersion = cache(async () => {
  const tournament = await currentTournament();
  try {
    return tournament ? await getLogoVersion(tournament.id) : null;
  } catch {
    return null; // No logo is better than no page.
  }
});

const DESCRIPTION = "排球盃賽的隊伍名單、賽程、即時比分與戰績";

// The share preview (LINE, iMessage, Facebook) shows the current cup: its
// name as the title, its logo and color as the picture (D25). og:title is
// separate from <title>, so a page can still set its own.
export async function generateMetadata(): Promise<Metadata> {
  const tournament = await currentTournament();
  const image = ogImageSrc(tournament?.theme_color, await currentLogoVersion());
  return {
    metadataBase: siteUrl(),
    title: "VolleyPal",
    description: DESCRIPTION,
    applicationName: "VolleyPal",
    manifest: "/manifest.webmanifest",
    appleWebApp: {
      capable: true,
      title: "VolleyPal",
      statusBarStyle: "black-translucent",
    },
    icons: {
      icon: [
        { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
        { url: "/favicon-16.png", sizes: "16x16", type: "image/png" },
        { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
        { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
      apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
    },
    formatDetection: { telephone: false },
    openGraph: {
      type: "website",
      locale: "zh_TW",
      siteName: "VolleyPal",
      title: tournament?.name || "VolleyPal",
      description: DESCRIPTION,
      images: [{ url: image, type: "image/png", ...OG_SIZE }],
    },
    // Title, description and image are filled in from openGraph.
    twitter: { card: "summary_large_image" },
  };
}

// The browser's theme-color follows the cup's theme color (D25). The PWA
// manifest's theme_color and icons stay VolleyPal: installed home-screen
// icons are cached by the phone and wouldn't follow a change anyway.
export async function generateViewport(): Promise<Viewport> {
  const tournament = await currentTournament();
  return {
    themeColor: themeOf(tournament?.theme_color).primary,
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
    userScalable: false,
  };
}

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  let isAdmin = false;
  let locked = false;
  try {
    const sess = await getAdminSession();
    isAdmin = Boolean(sess.adminId);
    locked = Boolean(sess.locked);
  } catch {
    // Session cookie not configured yet — keep nav as public
  }
  let initialAnnouncements: AnnouncementItem[] = [];
  let emergencyConfig: {
    tournamentId: string;
    numCourts: number;
    allowed: boolean;
  } | null = null;
  const tournament = await currentTournament();
  const logoVersion = await currentLogoVersion();
  const logoSrc = logoVersion === null ? null : `/api/logo?v=${logoVersion}`;
  try {
    if (tournament) {
      initialAnnouncements = await listAnnouncements();
      // The emergency button only exists on the match day; the broadcast
      // route refuses other days too. Turned off on the day, it still shows
      // (greyed) so players know it's there and paused.
      if (isMatchDay(tournament.match_day_date, new Date(), APP_TZ)) {
        emergencyConfig = {
          tournamentId: tournament.id,
          numCourts: tournament.num_courts,
          allowed: tournament.allow_player_broadcast,
        };
      }
    }
  } catch {
    // DB unavailable — banner will hydrate from /api/announcements poll
  }
  return (
    <html
      lang="zh-Hant"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-dvh antialiased dark`}
      // D25: the cup's theme color, as CSS variables every themed class
      // reads. Inline styles are allowed by the CSP (style-src 'unsafe-inline').
      style={themeStyle(tournament?.theme_color) as React.CSSProperties}
    >
      <body
        // Grammarly / LanguageTool / other page-modifying extensions inject
        // attributes into <body> before React hydrates, causing a spurious
        // "attributes didn't match" warning. suppressHydrationWarning
        // silences ONE level (body itself) — doesn't affect real mismatches
        // deeper in the tree.
        suppressHydrationWarning
        className="min-h-dvh flex flex-col bg-background text-foreground"
      >
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
          <AnnouncementsProvider initial={initialAnnouncements}>
            <AppHeader cupName={tournament?.name ?? null} logoSrc={logoSrc} />
            <main
              className="flex-1 mx-auto w-full max-w-md"
              style={{
                // Header (sticky) handles safe-area-inset-top itself — main
                // just needs a small breathing room below it.
                paddingTop: "1rem",
                paddingBottom: "calc(env(safe-area-inset-bottom) + 5.5rem)",
                paddingLeft: "max(1rem, env(safe-area-inset-left))",
                paddingRight: "max(1rem, env(safe-area-inset-right))",
              }}
            >
              {children}
            </main>
            <BottomNav
              isAdmin={isAdmin}
              locked={locked}
              emergency={emergencyConfig}
            />
            <AnnouncementCenter />
          </AnnouncementsProvider>
          {/* Shove toasts below the iOS notch AND the 48px app header so they
              don't collide with the header's blur layer. mobileOffset is not
              optional here: at ≤600px Sonner switches to --mobile-offset-*
              and ignores `offset` entirely, falling back to a flat 16px —
              which lands inside the notch once viewport-fit=cover extends the
              viewport under it. Keys we omit keep Sonner's 16px default. */}
          <Toaster
            richColors
            theme="dark"
            position="top-center"
            offset={{ top: "calc(env(safe-area-inset-top) + 3.5rem)" }}
            mobileOffset={{ top: "calc(env(safe-area-inset-top) + 3.5rem)" }}
          />
          <RegisterServiceWorker />
        </ThemeProvider>
      </body>
    </html>
  );
}
