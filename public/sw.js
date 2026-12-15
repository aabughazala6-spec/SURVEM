/**
 * SURVEM service worker — PS-18 D-229/D-232. Hand-written,
 * zero dependencies.
 *
 * Caches ONLY the app shell and static assets. Project data
 * lives in IndexedDB (Dexie) and API/sync traffic is never
 * cached: any non-GET request, any cross-origin request, and
 * any /rest/ or /auth/ path goes straight to the network.
 *
 * Update flow (declared, D-232): a new worker waits; the page
 * shows an update banner with a button; only the operator's
 * click posts SKIP_WAITING. No silent swap mid-work.
 */
const VERSION = "survem-shell-v18-1";
const SHELL = [
  "/",
  "/field",
  "/projects",
  "/manifest.webmanifest",
  "/icons/icon.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(SHELL)),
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
    // Shell-first for navigations so the app opens offline;
    // refresh the cached shell in the background when online.
    event.respondWith(
      caches.match(request, { ignoreSearch: true }).then((cached) => {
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
          .catch(() => cached || caches.match("/field"));
        return cached || network;
      }),
    );
    return;
  }

  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest"
  ) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches
                .open(VERSION)
                .then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
  // Everything else: network only, never cached.
});
