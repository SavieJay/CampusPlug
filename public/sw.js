/* CampusPlug service worker (hand-written, see DECISIONS D8).
 *
 * - Precaches the offline page and icons.
 * - Static build assets (/_next/static) are immutable: cache-first.
 * - Images: stale-while-revalidate, capped, so catalogues load from the phone on repeat visits.
 * - Pages: network-first. Public pages (home, storefronts, product pages, legal) are cached for offline reading.
 * - The reseller catalogue (list and product pages) is cached the same way in its own cache, so resellers can
 *   browse what they've already opened with no data (DECISIONS D67). It holds no buyer or account data, and
 *   sign-out deletes it. Other signed-in pages are never stored on the device, for privacy on shared phones.
 * - API calls, React Server Component requests and share cards (prices change) always go to the network.
 */
const VERSION = "v3";
const STATIC_CACHE = `cp-static-${VERSION}`;
const IMAGE_CACHE = `cp-images-${VERSION}`;
const PAGE_CACHE = `cp-pages-${VERSION}`;
const CATALOGUE_CACHE = `cp-catalogue-${VERSION}`;
const PRECACHE = ["/offline", "/icons/icon-192.png", "/icons/icon-512.png"];
const MAX_IMAGES = 120;
const MAX_PAGES = 30;
const MAX_CATALOGUE_PAGES = 40;
const NETWORK_TIMEOUT_MS = 5000;
const PUBLIC_PAGE = /^\/($|s\/[a-z0-9-]+(\/p\/[A-Z0-9]+)?\/?$|privacy$|prohibited-items$)/;
const CATALOGUE_PAGE = /^\/reseller\/catalogue(\/[a-z0-9]+)?\/?$/;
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
  if (event.data === "clear-pages") event.waitUntil(Promise.all([caches.delete(PAGE_CACHE), caches.delete(CATALOGUE_CACHE)]));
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

/** `store`: the cache to keep this page in (null: never stored), and how many pages that cache keeps. */
async function networkFirstPage(request, store) {
  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), NETWORK_TIMEOUT_MS)),
    ]);
    // Never keep a redirect (e.g. signed out → /login) under the page's address.
    if (store && response.ok && !response.redirected) {
      const cache = await caches.open(store.name);
      await cache.put(request, response.clone());
      trim(store.name, store.max);
    }
    return response;
  } catch {
    const cached = store ? await caches.match(request, { cacheName: store.name }) : undefined;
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
    const store = PUBLIC_PAGE.test(url.pathname)
      ? { name: PAGE_CACHE, max: MAX_PAGES }
      : CATALOGUE_PAGE.test(url.pathname)
        ? { name: CATALOGUE_CACHE, max: MAX_CATALOGUE_PAGES }
        : null;
    event.respondWith(networkFirstPage(request, store));
  }
});
