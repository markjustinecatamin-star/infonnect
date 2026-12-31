/**
 * Infonnect Service Worker — Offline-First Edition (v2)
 * - infonnect-static-v2: HTML shell, CSS, JS modules, SVG brand icons
 * - infonnect-media-v2: Up to 30 most recent Supabase WebP cover photos (LRU)
 * - Security: Never caches dashboard.html or authenticated Supabase REST/Auth requests
 */

const STATIC_CACHE = "infonnect-static-v2";
const MEDIA_CACHE = "infonnect-media-v2";
const MAX_MEDIA_ENTRIES = 30;

const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/article.html",
  "/offline.html",
  "/manifest.json",
  "/assets/css/styles.css",
  "/assets/js/config.js",
  "/assets/js/db.js",
  "/assets/js/auth.js",
  "/assets/js/crypto.js",
  "/assets/js/ui.js",
  "/assets/js/image-compress.js",
  "/assets/icons/favicon.svg",
  "/assets/icons/logo.svg",
  "/assets/icons/offline-photo.svg",
];

/* -------------------------------------------------------------------------- */
/* LIFECYCLE: INSTALL & ACTIVATE                                              */
/* -------------------------------------------------------------------------- */

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        Promise.allSettled(
          STATIC_ASSETS.map((url) =>
            cache.add(new Request(url, { cache: "reload" }))
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  const allowedCaches = new Set([STATIC_CACHE, MEDIA_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !allowedCaches.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

/* -------------------------------------------------------------------------- */
/* LRU MEDIA CACHE EVICTION                                                   */
/* -------------------------------------------------------------------------- */

async function putWithLRU(cacheName, request, response, maxEntries) {
  const cache = await caches.open(cacheName);
  // Delete first so re-putting moves this entry to the end (most recently used)
  await cache.delete(request);
  await cache.put(request, response);

  const keys = await cache.keys();
  if (keys.length > maxEntries) {
    const excess = keys.length - maxEntries;
    await Promise.all(keys.slice(0, excess).map((oldKey) => cache.delete(oldKey)));
  }
}

async function touchLRU(cacheName, request, response) {
  const cache = await caches.open(cacheName);
  await cache.delete(request);
  await cache.put(request, response.clone());
}

/* -------------------------------------------------------------------------- */
/* FETCH ROUTING                                                              */
/* -------------------------------------------------------------------------- */

function isSupabaseMediaRequest(url) {
  return (
    url.hostname.endsWith(".supabase.co") &&
    url.pathname.includes("/storage/v1/object/public/article-media/")
  );
}

function isBypassedRequest(url, request) {
  if (request.method !== "GET") return true;
  if (url.pathname.endsWith("/dashboard.html")) return true;
  if (url.pathname.endsWith("/env.js")) return true;
  if (
    url.hostname.endsWith(".supabase.co") &&
    !isSupabaseMediaRequest(url)
  ) {
    return true;
  }
  return false;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (isBypassedRequest(url, request)) return;

  // 1. Supabase WebP Cover Photos -> Cache-first with LRU eviction (max 30)
  if (isSupabaseMediaRequest(url)) {
    event.respondWith(
      caches.open(MEDIA_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) {
          touchLRU(MEDIA_CACHE, request, cached).catch(() => {});
          return cached;
        }
        try {
          const networkResponse = await fetch(request);
          if (networkResponse && networkResponse.ok) {
            putWithLRU(
              MEDIA_CACHE,
              request,
              networkResponse.clone(),
              MAX_MEDIA_ENTRIES
            ).catch(() => {});
          }
          return networkResponse;
        } catch {
          return caches.match("/assets/icons/offline-photo.svg");
        }
      })
    );
    return;
  }

  // 2. HTML Navigation -> Network-first, fallback to cache, then offline.html
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && url.origin === self.location.origin) {
            const copy = response.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          return cached || caches.match("/offline.html");
        })
    );
    return;
  }

  // 3. Same-Origin Static Assets (CSS, JS, SVG) -> Stale-While-Revalidate
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((response) => {
            if (response && response.ok) {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => null);

        return cached || (await networkPromise) || Response.error();
      })
    );
  }
});