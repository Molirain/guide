import { api } from '@/lib/api';
import type { Bookmark } from '@/types';

const versionMap = new Map<string, number>();
const listeners = new Set<() => void>();
const attemptedOrigins = new Set<string>();
const inFlightOrigins = new Set<string>();

export function normalizeOrigin(rawUrl: string): string {
  try {
    const normalized = rawUrl.includes('://') ? rawUrl.trim() : `https://${rawUrl.trim()}`;
    const u = new URL(normalized);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

export function getFaviconCacheVersion(rawUrl: string): number {
  const origin = normalizeOrigin(rawUrl);
  return origin ? (versionMap.get(origin) ?? 0) : 0;
}

export function subscribeFaviconCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function bumpFaviconCacheVersion(rawUrl: string) {
  const origin = normalizeOrigin(rawUrl);
  if (!origin) return;
  versionMap.set(origin, (versionMap.get(origin) ?? 0) + 1);
  for (const fn of listeners) {
    fn();
  }
}

async function fetchWithTimeout(
  url: string,
  timeoutMs = 4000,
  credentials: RequestCredentials = 'omit',
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      mode: 'cors',
      credentials,
      cache: 'force-cache',
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Verifies a downloaded image blob is a genuine, non-empty, non-blank-white icon
 * so broken placeholders are never persisted to backend storage.
 */
async function validateIconBlob(blob: Blob): Promise<boolean> {
  if (blob.size < 48 || blob.size > 512 * 1024) return false;

  const mime = (blob.type || '').toLowerCase();
  if (mime.includes('text/html') || mime.includes('application/json') || mime.includes('text/plain')) {
    return false;
  }

  // Validate SVG payload text cleanly
  if (mime.includes('svg')) {
    const text = (await blob.text()).trim().toLowerCase();
    return text.includes('<svg') && !text.startsWith('<!doctype') && !text.startsWith('<html');
  }

  // Decode raster images and reject blank transparent or pure solid-white squares
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      const validDim = bitmap.width >= 12 && bitmap.height >= 12;
      if (!validDim) {
        bitmap.close();
        return false;
      }

      // Inspect a 16x16 downsample to detect completely blank or pure-white placeholder tiles
      const canvas = document.createElement('canvas');
      canvas.width = 16;
      canvas.height = 16;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, 16, 16);
        const pixels = ctx.getImageData(0, 0, 16, 16).data;
        let visibleCount = 0;
        let nonWhiteCount = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i];
          const g = pixels[i + 1];
          const b = pixels[i + 2];
          const a = pixels[i + 3];
          if (a > 24) {
            visibleCount++;
            if (r < 245 || g < 245 || b < 245) {
              nonWhiteCount++;
            }
          }
        }
        bitmap.close();
        if (visibleCount === 0) return false;
        // Reject completely pure-white solid blocks (no detail at all)
        if (visibleCount === 256 && nonWhiteCount === 0) return false;
        return true;
      }
      bitmap.close();
      return true;
    } catch {
      return false;
    }
  }

  return mime.startsWith('image/');
}

/**
 * Attempts to fetch a high-res favicon via the visiting user's browser network
 * (which can reach sites blocked from the server when the visitor's browser has proxy/access).
 */
async function fetchFaviconBlobViaBrowser(targetUrl: string): Promise<Blob | null> {
  const origin = normalizeOrigin(targetUrl);
  if (!origin) return null;

  let host = '';
  let hasCustomPort = false;
  try {
    const parsed = new URL(origin);
    host = parsed.hostname;
    hasCustomPort = Boolean(parsed.port && parsed.port !== '80' && parsed.port !== '443');
  } catch {
    return null;
  }
  if (!host) return null;

  // For direct origin requests, use credentials: 'include' so browsers attach mTLS client certificates!
  // (Chromium/Edge omits TLS client certs when credentials is 'omit'.)
  const originSources: { url: string; credentials: RequestCredentials }[] = [
    { url: `${origin}/favicon.ico`, credentials: 'include' },
    { url: `${origin}/favicon.svg`, credentials: 'include' },
    { url: `${origin}/favicon.png`, credentials: 'include' },
    { url: `${origin}/images/favicon-32x32.png`, credentials: 'include' },
    { url: `${origin}/apple-touch-icon.png`, credentials: 'include' },
  ];

  // Public CORS favicon providers (require credentials: 'omit' for ACAO: *; only useful on standard ports)
  const publicSources: { url: string; credentials: RequestCredentials }[] = hasCustomPort
    ? []
    : [
        { url: `https://icon.horse/icon/${encodeURIComponent(host)}`, credentials: 'omit' },
        { url: `https://unavatar.io/${encodeURIComponent(host)}?fallback=false`, credentials: 'omit' },
        { url: `https://favicon.im/${encodeURIComponent(host)}?larger=true`, credentials: 'omit' },
        { url: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`, credentials: 'omit' },
        { url: `https://icons.duckduckgo.com/ip3/${encodeURIComponent(host)}.ico`, credentials: 'omit' },
      ];

  const sources = hasCustomPort ? originSources : [...publicSources, ...originSources];

  for (const src of sources) {
    try {
      const resp = await fetchWithTimeout(src.url, 3800, src.credentials);
      if (!resp.ok) continue;
      const blob = await resp.blob();
      if (await validateIconBlob(blob)) {
        return blob;
      }
    } catch {
      // Expected on CORS-restricted or unreachable origins; try next candidate silently.
    }
  }
  return null;
}

/**
 * Syncs a single bookmark URL's favicon from the visitor's browser to the backend permanent cache.
 */
export async function syncSingleFavicon(targetUrl: string, force = false): Promise<boolean> {
  const origin = normalizeOrigin(targetUrl);
  if (!origin) return false;
  if (!force && (attemptedOrigins.has(origin) || inFlightOrigins.has(origin))) {
    return false;
  }

  inFlightOrigins.add(origin);
  attemptedOrigins.add(origin);
  try {
    const blob = await fetchFaviconBlobViaBrowser(targetUrl);
    if (!blob) return false;
    await api.uploadFaviconCache(targetUrl, blob);
    bumpFaviconCacheVersion(targetUrl);
    return true;
  } catch {
    return false;
  } finally {
    inFlightOrigins.delete(origin);
  }
}

/**
 * Checks all auto-icon bookmarks (including bookmarks inside folders) against the backend disk cache.
 * For any origin missing on the server (e.g. blocked from the server's network), silently fetches the
 * icon using the visitor's browser network and uploads it back to the server's permanent cache.
 */
export async function syncMissingFavicons(bookmarks: Bookmark[], canWrite: boolean): Promise<void> {
  if (!canWrite || bookmarks.length === 0) return;

  const autoUrls: string[] = [];
  const seenOrigins = new Set<string>();
  for (const b of bookmarks) {
    if (b.type !== 'link') continue;
    if (b.icon_type && b.icon_type !== 'auto') continue;
    const origin = normalizeOrigin(b.url);
    if (!origin || seenOrigins.has(origin) || attemptedOrigins.has(origin)) continue;
    seenOrigins.add(origin);
    autoUrls.push(b.url);
  }
  if (autoUrls.length === 0) return;

  let missingUrls: string[] = [];
  try {
    const res = await api.checkMissingFavicons(autoUrls);
    missingUrls = res.missing_urls || [];
  } catch {
    return;
  }
  if (missingUrls.length === 0) return;

  // Run with bounded concurrency (3) so page load remains completely snappy
  const concurrency = 3;
  let cursor = 0;
  const worker = async () => {
    while (cursor < missingUrls.length) {
      const idx = cursor++;
      const url = missingUrls[idx];
      if (!url) continue;
      await syncSingleFavicon(url, false);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, missingUrls.length) }, () => worker()));
}
