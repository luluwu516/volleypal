/**
 * VolleyPal — minimal service worker.
 *
 * Purpose: make the app installable (Chrome / Edge require a SW) and provide
 * basic offline-friendly caching for the shell + static assets. Live data
 * (/api/*) always goes to the network so scores stay fresh.
 *
 * Strategies:
 *   - Same-origin GET navigation:  network-first, fall back to the cached
 *                                  page or offline.html; /admin/* never cached
 *   - Static assets (_next/static, /icon, manifest):  cache-first
 *   - /api/*:                       network-only (no SW intervention)
 */

// Bump on any release that should replace what installed apps hold: a
// changed file makes the browser install this worker, and activate deletes
// every other cache. v9: admin pages are no longer cached (see the navigate
// handler), so phones drop the admin pages v8 stored.
const CACHE = "volleypal-v9";
const OFFLINE_URL = "/offline.html";
const SHELL = [
  "/",
  OFFLINE_URL,
  "/manifest.webmanifest",
  "/favicon-32.png",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/logo.png",
  "/apple-touch-icon.png",
];

// No skipWaiting() / clients.claim() — a new SW installed during an event
// day (e.g. mid-match hotfix) waits in the background. It only takes over
// when the user closes every VolleyPal tab and reopens, so scoring in
// progress never gets interrupted by a forced page reload.
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
      ),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // always network

  // Static assets — cache-first
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icon") ||
    url.pathname.startsWith("/favicon") ||
    url.pathname === "/logo.png" ||
    url.pathname === "/manifest.webmanifest" ||
    url.pathname === "/apple-touch-icon.png"
  ) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((res) => {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
            return res;
          }),
      ),
    );
    return;
  }

  // HTML navigation — network-first. Offline fallback order:
  //   1. exact cached response for this URL (previously visited while online)
  //   2. dedicated /offline.html so the URL bar reflects reality and the user
  //      knows why nothing loaded — never the "/" shell served under a
  //      different URL, which made navigations appear silently stuck.
  // Admin pages are never stored: they hold registrants' emails and phones,
  // and a cached copy would be served offline to whoever holds the phone
  // next (a player with a referee-locked phone, or after logout), bypassing
  // the server's login and lock checks. Offline they get offline.html.
  if (req.mode === "navigate") {
    const cacheable = !url.pathname.startsWith("/admin");
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (cacheable) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() =>
          (cacheable ? caches.match(req) : Promise.resolve(undefined)).then(
            (m) => m || caches.match(OFFLINE_URL),
          ),
        ),
    );
  }
});
