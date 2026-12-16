/* FocusGuide Service Worker — App Shell + Persistent Media/Favicon/Font Cache */
const BUILD_ID = '__FG_BUILD_ID__';
const PRECACHE_URLS = __FG_PRECACHE_URLS__;

const SHELL_CACHE = `fg-shell-${BUILD_ID}`;
const MEDIA_CACHE = 'fg-media-v1';
const FAVICON_CACHE = 'fg-favicons-v2';
const FONT_CACHE = 'fg-fonts-v1';

const MAX_MEDIA_ENTRIES = 32;
const MAX_FAVICON_ENTRIES = 260;
const MAX_FONT_ENTRIES = 40;

const KEEP_CACHES = new Set([SHELL_CACHE, MEDIA_CACHE, FAVICON_CACHE, FONT_CACHE]);

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const excess = keys.length - maxEntries;
    for (let i = 0; i < excess; i++) {
      await cache.delete(keys[i]);
    }
  } catch {
    // Ignore storage trim errors.
  }
}

async function notifyClients(message) {
  try {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: false });
    for (const client of list) {
      client.postMessage(message);
    }
  } catch {
    // Ignore broadcast failures.
  }
}

/**
 * Strips the `redirected` flag from a Response before caching or serving to a navigation request.
 * Browsers reject navigation responses with `redirected === true` (ERR_FAILED) when redirect mode is manual.
 */
async function sanitizeNavigationResponse(resp) {
  if (!resp || !resp.redirected) return resp;
  const body = await resp.clone().arrayBuffer();
  const headers = new Headers(resp.headers);
  return new Response(body, {
    status: resp.status,
    statusText: resp.statusText,
    headers,
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.allSettled(
        PRECACHE_URLS.map(async (url) => {
          const req = new Request(url, { cache: 'reload', credentials: 'same-origin' });
          const resp = await fetch(req);
          if (resp.ok) {
            const clean = await sanitizeNavigationResponse(resp);
            await cache.put(url, clean);
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('fg-') && !KEEP_CACHES.has(name))
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
      await notifyClients({ type: 'FG_SW_ACTIVATED', buildId: BUILD_ID });
    })(),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'FG_SKIP_WAITING') {
    void self.skipWaiting();
    return;
  }

  if (data.type === 'FG_CLEAR_CACHES') {
    event.waitUntil(
      (async () => {
        const names = await caches.keys();
        await Promise.all(names.filter((n) => n.startsWith('fg-')).map((n) => caches.delete(n)));
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage({ ok: true });
        }
      })(),
    );
    return;
  }

  if (data.type === 'FG_CLEAR_FAVICON_CACHE') {
    event.waitUntil(
      (async () => {
        await caches.delete(FAVICON_CACHE);
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage({ ok: true });
        }
      })(),
    );
    return;
  }

  if (data.type === 'FG_GET_STATUS') {
    event.waitUntil(
      (async () => {
        let shellCount = 0;
        let mediaCount = 0;
        let faviconCount = 0;
        try {
          shellCount = (await (await caches.open(SHELL_CACHE)).keys()).length;
          mediaCount = (await (await caches.open(MEDIA_CACHE)).keys()).length;
          faviconCount = (await (await caches.open(FAVICON_CACHE)).keys()).length;
        } catch {
          // Ignore cache inspection failures.
        }
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage({
            buildId: BUILD_ID,
            shellCount,
            mediaCount,
            faviconCount,
          });
        }
      })(),
    );
  }
});

function isBingWallpaperImage(url) {
  return (
    (url.hostname === 'www.bing.com' || url.hostname === 'cn.bing.com' || url.hostname.endsWith('.bing.com')) &&
    url.pathname.startsWith('/th')
  );
}

function isGoogleFontHost(url) {
  return url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
}

function isFallbackFaviconHost(url) {
  if (url.hostname === 'www.google.com' && url.pathname === '/s2/favicons') return true;
  if (url.hostname.endsWith('.gstatic.com') && url.pathname.startsWith('/faviconV2')) return true;
  if (url.hostname === 'icons.duckduckgo.com' && url.pathname.startsWith('/ip3/')) return true;
  return false;
}

async function handleNavigation(request, event) {
  try {
    const cache = await caches.open(SHELL_CACHE);
    const rawCached = (await cache.match('/')) || (await cache.match('/index.html'));
    const cached = rawCached && !rawCached.redirected ? rawCached : null;

    const revalidate = (async () => {
      try {
        const freshRaw = await fetch(new Request('/', { cache: 'no-cache', credentials: 'same-origin' }));
        if (!freshRaw || !freshRaw.ok) return null;
        const fresh = await sanitizeNavigationResponse(freshRaw);
        const oldEtag = cached ? cached.headers.get('ETag') : null;
        const newEtag = fresh.headers.get('ETag');
        await cache.put('/', fresh.clone());
        if (cached && oldEtag && newEtag && oldEtag !== newEtag) {
          await notifyClients({ type: 'FG_APP_UPDATED', buildId: BUILD_ID });
        }
        return fresh;
      } catch {
        return null;
      }
    })();

    if (cached) {
      event.waitUntil(revalidate);
      return cached;
    }

    const networkResp = await revalidate;
    if (networkResp) return networkResp;
  } catch {
    // Fall back directly to network so SW can never block page navigation.
  }
  return fetch(request);
}

async function handleCacheFirst(request, cacheName, maxEntries, allowOpaque) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const resp = await fetch(request);
  if (resp && (resp.ok || (allowOpaque && resp.type === 'opaque'))) {
    await cache.put(request, resp.clone());
    if (maxEntries > 0) {
      void trimCache(cacheName, maxEntries);
    }
  }
  return resp;
}

async function handleStaleWhileRevalidate(request, cacheName, maxEntries, event) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  const networkPromise = fetch(request)
    .then(async (resp) => {
      if (resp && resp.ok) {
        await cache.put(request, resp.clone());
        if (maxEntries > 0) {
          void trimCache(cacheName, maxEntries);
        }
      }
      return resp;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(networkPromise);
    return cached;
  }

  const fresh = await networkPromise;
  if (fresh) return fresh;
  return fetch(request);
}

async function handleFavicon(request, url, event) {
  const cache = await caches.open(FAVICON_CACHE);
  const targetParam = url.searchParams.get('url');
  const canonicalUrl = targetParam
    ? `${url.origin}/api/v1/favicon?url=${encodeURIComponent(targetParam)}`
    : request.url;
  const isExplicitRefresh = url.searchParams.has('v');

  const fetchAndSync = async () => {
    try {
      const resp = await fetch(new Request(canonicalUrl, { cache: 'no-cache', credentials: 'same-origin' }));
      if (resp && resp.ok) {
        await cache.put(canonicalUrl, resp.clone());
        void trimCache(FAVICON_CACHE, MAX_FAVICON_ENTRIES);
      } else if (resp && (resp.status === 404 || resp.status === 410)) {
        // Evict stale/deleted server cache immediately so mTLS/direct icons never revert to zombie icons on F5.
        await cache.delete(canonicalUrl);
      }
      return resp;
    } catch {
      return null;
    }
  };

  if (isExplicitRefresh) {
    const fresh = await fetchAndSync();
    if (fresh) return fresh;
    const fallback = await cache.match(canonicalUrl);
    if (fallback) return fallback;
    return fetch(request);
  }

  const cached = await cache.match(canonicalUrl);
  const revalidate = fetchAndSync();
  if (cached) {
    event.waitUntil(revalidate);
    return cached;
  }

  const fresh = await revalidate;
  if (fresh) return fresh;
  return fetch(request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  const sameOrigin = url.origin === self.location.origin;

  // 1. HTML page navigation -> Instant App Shell + background ETag revalidation
  if (sameOrigin && (request.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html')) {
    event.respondWith(handleNavigation(request, event));
    return;
  }

  // 2. Vite content-hashed immutable assets -> 0ms Cache-First
  if (sameOrigin && url.pathname.startsWith('/assets/')) {
    event.respondWith(handleCacheFirst(request, SHELL_CACHE, 0, false));
    return;
  }

  // 3. Static root branding files -> Stale-While-Revalidate
  if (sameOrigin && (url.pathname === '/favicon.svg' || url.pathname === '/manifest.webmanifest')) {
    event.respondWith(handleStaleWhileRevalidate(request, SHELL_CACHE, 0, event));
    return;
  }

  // 4. Uploaded / favorited local wallpapers -> Cache-First (immutable filenames)
  if (sameOrigin && url.pathname.startsWith('/uploads/wallpapers/')) {
    event.respondWith(handleCacheFirst(request, MEDIA_CACHE, MAX_MEDIA_ENTRIES, false));
    return;
  }

  // 5. Cached favicons from FocusGuide backend -> Canonical-key SWR with 404 eviction & refresh overwrite
  if (sameOrigin && url.pathname === '/api/v1/favicon') {
    event.respondWith(handleFavicon(request, url, event));
    return;
  }

  // 6. Bing wallpaper images -> Cache-First (opaque responses supported safely)
  if (!sameOrigin && isBingWallpaperImage(url)) {
    event.respondWith(handleCacheFirst(request, MEDIA_CACHE, MAX_MEDIA_ENTRIES, true));
    return;
  }

  // 7. Google Fonts -> Cache-First for binary woff2, SWR for stylesheet CSS
  if (!sameOrigin && isGoogleFontHost(url)) {
    if (url.hostname === 'fonts.gstatic.com') {
      event.respondWith(handleCacheFirst(request, FONT_CACHE, MAX_FONT_ENTRIES, true));
    } else {
      event.respondWith(handleStaleWhileRevalidate(request, FONT_CACHE, MAX_FONT_ENTRIES, event));
    }
    return;
  }

  // 8. Fallback public favicon providers (Google S2 / gstatic / DuckDuckGo) -> Cache-First on local SSD
  if (!sameOrigin && isFallbackFaviconHost(url)) {
    event.respondWith(handleCacheFirst(request, FAVICON_CACHE, MAX_FAVICON_ENTRIES, true));
    return;
  }

  // All other API endpoints (/api/v1/*), WebSockets, and external mTLS hosts pass through untouched.
});
