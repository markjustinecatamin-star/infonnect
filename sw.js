/**
 * Infonnect — Offline-First Service Worker (Stale-While-Revalidate)
 *
 * Security & Cache Isolation Rules:
 * 1. NEVER cache /dashboard.html, auth endpoints, or any request carrying an
 *    Authorization header.
 * 2. Only cache same-origin static UI assets and public GET requests for
 *    published articles (`status=eq.published`).
 * 3. Always fall back to /offline.html when an uncached navigation fails offline.
 */

const STATIC_CACHE = "infonnect-static-v1";
const DATA_CACHE = "infonnect-public-data-v1";

const PRECACHE_URLS = [
  "/",
  "/index.html",
  "/article.html",
  "/offline.html",
  "/manifest.json",
  "/assets/css/styles.css",
  "/assets/js/config.js",
  "/assets/js/crypto.js",
  "/assets/js/db.js",
  "/assets/js/ui.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== STATIC_CACHE && key !== DATA_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

/**
 * Returns true if the request touches sensitive/authenticated resources that
 * must NEVER be stored in Cache API.
 */
function isSensitiveRequest(request, url) {
  if (request.method !== "GET") return true;
  if (url.pathname.startsWith("/dashboard.html")) return true;
  if (url.pathname.includes("/auth/v1/")) return true;
  if (url.pathname.includes("/rest/v1/profiles")) return true;
  if (url.pathname.includes("/rest/v1/audit_logs")) return true;
  if (request.headers.has("Authorization")) return true;
  return false;
}

/**
 * Returns true only for public Supabase published-article GET queries.
 */
function isPublicArticleApi(url) {
  return (
    url.hostname.endsWith(".supabase.co") &&
    url.pathname.includes("/rest/v1/articles") &&
    url.searchParams.get("status") === "eq.published"
  );
}

/**
 * Stale-While-Revalidate helper: serves cached copy immediately while
 * refreshing it in the background when online.
 */
async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cachedResponse = await cache.match(request);

  const networkPromise = fetch(request)
    .then((networkResponse) => {
      if (networkResponse && networkResponse.ok) {
        cache.put(request, networkResponse.clone());
      }
      return networkResponse;
    })
    .catch(() => null);

  if (cachedResponse) {
    return cachedResponse;
  }

  const networkResponse = await networkPromise;
  if (networkResponse) {
    return networkResponse;
  }

  if (request.mode === "navigate") {
    return caches.match("/offline.html");
  }

  return new Response("Offline", {
    status: 503,
    statusText: "Service Unavailable",
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Never intercept or cache non-GET, dashboard, or authenticated traffic
  if (isSensitiveRequest(request, url)) {
    return;
  }

  // Cache public published article API queries
  if (isPublicArticleApi(url)) {
    event.respondWith(staleWhileRevalidate(request, DATA_CACHE));
    return;
  }

  // Cache same-origin static assets & public reader pages
  if (url.origin === self.location.origin) {
    event.respondWith(staleWhileRevalidate(request, STATIC_CACHE));
    return;
  }
});