/* CampusPlug service worker (hand-written, see DECISIONS D8).
 *
 * - Precaches the offline page and icons.
 * - Static build assets (/_next/static) are immutable: cache-first.
 * - Images: stale-while-revalidate, capped, so catalogues load from the phone on repeat visits.
 * - Pages: network-first. Only public pages (home, storefronts, product pages, legal) are cached for offline
 *   reading; signed-in pages are never stored on the device, for privacy on shared phones.
 * - API calls, React Server Component requests and share cards (prices change) always go to the network.
 */
const VERSION = "v2";
const STATIC_CACHE = `cp-static-${VERSION}`;
const IMAGE_CACHE = `cp-images-${VERSION}`;
const PAGE_CACHE = `cp-pages-${VERSION}`;
const PRECACHE = ["/offline", "/icons/icon-192.png", "/icons/icon-512.png"];
const MAX_IMAGES = 120;
const MAX_PAGES = 30;
const NETWORK_TIMEOUT_MS = 5000;
const PUBLIC_PAGE = /^\/($|s\/[a-z0-9-]+(\/p\/[A-Z0-9]+)?\/?$|privacy$|prohibited-items$)/;
const SHARE_CARD = /^\/s\/[a-z0-9-]+\/p\/[A-Z0-9]+\/card$/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("cp-") && !k.endsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  // Sent on sign-out so nothing personal lingers.
  if (event.data === "clear-pages") event.waitUntil(caches.delete(PAGE_CACHE));
});

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) (await caches.open(STATIC_CACHE)).put(request, response.clone());
  return response;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone()).then(() => trim(IMAGE_CACHE, MAX_IMAGES));
      return response;
    })
    .catch(() => cached);
  return cached || network;
}

async function networkFirstPage(request, cacheable) {
  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), NETWORK_TIMEOUT_MS)),
    ]);
    if (cacheable && response.ok) {
      const cache = await caches.open(PAGE_CACHE);
      await cache.put(request, response.clone());
      trim(PAGE_CACHE, MAX_PAGES);
    }
    return response;
  } catch {
    const cached = cacheable ? await caches.match(request) : undefined;
    return cached || (await caches.match("/offline")) || Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  if (request.headers.get("RSC") || url.searchParams.has("_rsc")) return;
  if (SHARE_CARD.test(url.pathname)) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
  } else if (request.destination === "image" || url.pathname.startsWith("/_next/image")) {
    event.respondWith(staleWhileRevalidate(request));
  } else if (request.mode === "navigate") {
    event.respondWith(networkFirstPage(request, PUBLIC_PAGE.test(url.pathname)));
  }
});
