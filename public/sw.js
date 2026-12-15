/**
 * SURVEM service worker — PS-18 D-229/D-232, review M8.
 * Hand-written, zero dependencies.
 *
 * Declared semantics:
 * - Navigations are NETWORK-FIRST: online always gets the
 *   fresh page; the cached shell is only the offline
 *   fallback. Only the three shell routes (/, /field,
 *   /projects) are ever cached as navigations — arbitrary
 *   project routes are never written to the cache, and an
 *   offline navigation to one falls back to the /field
 *   shell (data lives in IndexedDB).
 * - Static assets (/_next/static/, /icons/, manifest) are
 *   stale-while-revalidate.
 * - Project data lives in IndexedDB (Dexie); API/sync
 *   traffic is never cached: non-GET, cross-origin, /rest/
 *   and /auth/ go straight to the network.
 * - Install is resilient: each shell asset caches
 *   independently; one 404 cannot fail the whole install.
 * - Update flow (D-232): a new worker waits; the page shows
 *   an update banner; only the operator's click posts
 *   SKIP_WAITING. No silent swap mid-work.
 */
const VERSION = "survem-shell-v18-2";
const SHELL = [
  "/",
  "/field",
  "/projects",
  "/manifest.webmanifest",
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];
const SHELL_ROUTES = new Set(["/", "/field", "/projects"]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) =>
      Promise.allSettled(SHELL.map((url) => cache.add(url))),
    ),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== VERSION)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

function isCacheable(url) {
  // Cross-origin is never cached — this includes Esri
  // basemap tiles (PS-19 D-258: online only, no tile cache).
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith("/rest/")) return false;
  if (url.pathname.startsWith("/auth/")) return false;
  return true;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (!isCacheable(url)) return;

  if (request.mode === "navigate") {
    // Network-first (M8): fresh page online; cached shell
    // only as offline fallback. Only shell routes cache.
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && SHELL_ROUTES.has(url.pathname)) {
            const copy = response.clone();
            caches
              .open(VERSION)
              .then((cache) => cache.put(url.pathname, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached =
            (await caches.match(url.pathname, { ignoreSearch: true })) ||
            (await caches.match("/field"));
          return cached || Response.error();
        }),
    );
    return;
  }

  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest"
  ) {
    // Stale-while-revalidate for static assets.
    event.respondWith(
      caches.match(request).then((cached) => {
        const network = fetch(request)
          .then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches
                .open(VERSION)
                .then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => cached);
        return cached || network;
      }),
    );
  }
  // Everything else: network only, never cached.
});
