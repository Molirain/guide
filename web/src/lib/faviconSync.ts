import { api } from '@/lib/api';
import type { Bookmark } from '@/types';

const versionMap = new Map<string, number>();
const listeners = new Set<() => void>();
const attemptedOrigins = new Set<string>();
const inFlightOrigins = new Set<string>();
let batchInFlight = false;

const SESSION_COOLDOWN_KEY = 'fg_favicon_sync_cooldown_v1';
const SESSION_COOLDOWN_MS = 15 * 60 * 1000;
const DIRECT_ORIGIN_KEY = 'fg_direct_icon_origins_v1';
const DIRECT_ORIGIN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // Weekly recheck against server cache
const RESOLVED_ICON_KEY = 'fg_resolved_icon_cache_v1';
const RESOLVED_URL_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days for winning icon URL
const RESOLVED_NONE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours for sites with genuinely no icon

export type ResolvedIconEntry =
  | { kind: 'url'; src: string; exp: number }
  | { kind: 'none'; exp: number };

let resolvedMemCache: Record<string, ResolvedIconEntry> | null = null;

/**
 * Validates that a hostname is a genuine fetchable domain/IP (prevents partial keystroke spam
 * like "f", "fl", "h'tsidportal..." from firing useless DNS/HTTP requests while editing a URL).
 */
export function isValidFetchableHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  if (!h || h.length > 253) return false;
  if (h === 'localhost') return true;
  // Bracketed IPv6 literal
  if (h.startsWith('[') && h.endsWith(']')) {
    return /^[0-9a-f:]+$/i.test(h.slice(1, -1));
  }
  // Must contain a dot (valid domain or IPv4) and only safe hostname characters
  if (!h.includes('.') || h.startsWith('.') || h.endsWith('.') || h.includes('..')) {
    return false;
  }
  if (!/^[a-z0-9.-]+$/i.test(h)) {
    return false;
  }
  const labels = h.split('.');
  const tld = labels[labels.length - 1];
  // Either IPv4 (all numeric labels) or TLD with >= 2 chars
  const isIPv4 = labels.length === 4 && labels.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
  return isIPv4 || tld.length >= 2;
}

function loadResolvedCache(): Record<string, ResolvedIconEntry> {
  if (resolvedMemCache !== null) return resolvedMemCache;
  const fresh: Record<string, ResolvedIconEntry> = {};
  try {
    const raw = window.localStorage.getItem(RESOLVED_ICON_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, ResolvedIconEntry>;
      const now = Date.now();
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v.exp === 'number' && v.exp > now && (v.kind === 'none' || (v.kind === 'url' && typeof v.src === 'string' && v.src))) {
          fresh[k] = v;
        }
      }
    }
  } catch {
    // Ignore storage errors.
  }
  resolvedMemCache = fresh;
  return fresh;
}

function persistResolvedCache(map: Record<string, ResolvedIconEntry>): void {
  resolvedMemCache = map;
  try {
    const entries = Object.entries(map);
    // Keep storage tidy (cap at 300 origins)
    const trimmed = entries.length > 300 ? Object.fromEntries(entries.slice(entries.length - 300)) : map;
    resolvedMemCache = trimmed;
    window.localStorage.setItem(RESOLVED_ICON_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore quota errors.
  }
}

export function getResolvedIcon(rawUrl: string): ResolvedIconEntry | null {
  const origin = normalizeOrigin(rawUrl);
  if (!origin) return null;
  const map = loadResolvedCache();
  const entry = map[origin];
  if (!entry) return null;
  if (entry.exp <= Date.now()) {
    delete map[origin];
    persistResolvedCache(map);
    return null;
  }
  return entry;
}

export function rememberResolvedIcon(rawUrl: string, src: string): void {
  const origin = normalizeOrigin(rawUrl);
  if (!origin || !src) return;
  // Normalize ephemeral &v=... cache-buster on backend proxy URLs before saving so F5 reuses canonical SW cache.
  let canonicalSrc = src;
  if (canonicalSrc.startsWith('/api/v1/favicon?')) {
    canonicalSrc = canonicalSrc.replace(/&v=\d+$/, '');
  }
  const map = loadResolvedCache();
  const prev = map[origin];
  const now = Date.now();
  if (prev && prev.kind === 'url' && prev.src === canonicalSrc && prev.exp - now > RESOLVED_URL_TTL_MS / 2) {
    return;
  }
  map[origin] = { kind: 'url', src: canonicalSrc, exp: now + RESOLVED_URL_TTL_MS };
  persistResolvedCache(map);
}

export function rememberNoIcon(rawUrl: string): void {
  const origin = normalizeOrigin(rawUrl);
  if (!origin) return;
  const map = loadResolvedCache();
  map[origin] = { kind: 'none', exp: Date.now() + RESOLVED_NONE_TTL_MS };
  persistResolvedCache(map);
}

export function clearResolvedIcon(rawUrl: string): void {
  const origin = normalizeOrigin(rawUrl);
  if (!origin) return;
  const map = loadResolvedCache();
  if (origin in map) {
    delete map[origin];
    persistResolvedCache(map);
  }
}

function readDirectOrigins(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(DIRECT_ORIGIN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    const now = Date.now();
    const fresh: Record<string, number> = {};
    for (const [k, exp] of Object.entries(parsed)) {
      if (typeof exp === 'number' && exp > now) {
        fresh[k] = exp;
      }
    }
    return fresh;
  } catch {
    return {};
  }
}

/**
 * Returns true if this origin recently returned 404 from /api/v1/favicon (e.g. mTLS / intranet host)
 * so <SiteIcon /> can jump directly to browser-side mTLS <img> loading with zero latency on F5.
 */
export function isOriginDirect(rawUrl: string): boolean {
  const origin = normalizeOrigin(rawUrl);
  if (!origin) return false;
  const map = readDirectOrigins();
  return Boolean(map[origin] && map[origin] > Date.now());
}

export function markOriginDirect(rawUrl: string): void {
  const origin = normalizeOrigin(rawUrl);
  if (!origin) return;
  try {
    const map = readDirectOrigins();
    map[origin] = Date.now() + DIRECT_ORIGIN_TTL_MS;
    window.localStorage.setItem(DIRECT_ORIGIN_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors.
  }
}

export function clearOriginDirect(rawUrl: string): void {
  const origin = normalizeOrigin(rawUrl);
  if (!origin) return;
  try {
    const map = readDirectOrigins();
    if (origin in map) {
      delete map[origin];
      window.localStorage.setItem(DIRECT_ORIGIN_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore storage errors.
  }
}

export function clearAllOriginDirectHints(): void {
  try {
    window.localStorage.removeItem(DIRECT_ORIGIN_KEY);
    window.localStorage.removeItem(RESOLVED_ICON_KEY);
    window.sessionStorage.removeItem(SESSION_COOLDOWN_KEY);
    resolvedMemCache = {};
    attemptedOrigins.clear();
  } catch {
    // Ignore storage errors.
  }
}

function readSessionCooldowns(): Record<string, number> {
  try {
    const raw = window.sessionStorage.getItem(SESSION_COOLDOWN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    const now = Date.now();
    const fresh: Record<string, number> = {};
    for (const [k, exp] of Object.entries(parsed)) {
      if (typeof exp === 'number' && exp > now) {
        fresh[k] = exp;
      }
    }
    return fresh;
  } catch {
    return {};
  }
}

function isOriginInCooldown(origin: string): boolean {
  if (attemptedOrigins.has(origin)) return true;
  const map = readSessionCooldowns();
  return Boolean(map[origin] && map[origin] > Date.now());
}

function markOriginCooldown(origin: string): void {
  attemptedOrigins.add(origin);
  try {
    const map = readSessionCooldowns();
    map[origin] = Date.now() + SESSION_COOLDOWN_MS;
    window.sessionStorage.setItem(SESSION_COOLDOWN_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota/privacy restrictions.
  }
}

function clearOriginCooldown(origin: string): void {
  try {
    const map = readSessionCooldowns();
    if (origin in map) {
      delete map[origin];
      window.sessionStorage.setItem(SESSION_COOLDOWN_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore storage errors.
  }
}

export function normalizeOrigin(rawUrl: string): string {
  try {
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    const normalized = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
    const u = new URL(normalized);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    if (!isValidFetchableHost(u.hostname)) return '';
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

export function bumpFaviconCacheVersion(rawUrl: string) {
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

const ORIGIN_ICON_PATHS = [
  '/favicon.ico',
  '/favicon.svg',
  '/favicon.png',
  '/logo.png',
  '/logo.svg',
  '/apple-touch-icon.png',
  '/images/favicon-32x32.png',
] as const;

type OriginProbeOutcome =
  | { status: 'found'; blob: Blob }
  | { status: 'needs_credentials' }
  | { status: 'blocked_or_missing' };

/**
 * Probes candidate icon paths on a single origin using a specific credentials mode.
 * Circuit-breaks immediately on CORS/network TypeError so we never spam console errors across 7 paths.
 */
async function probeOriginPaths(
  origin: string,
  credentials: RequestCredentials,
): Promise<OriginProbeOutcome> {
  for (const path of ORIGIN_ICON_PATHS) {
    try {
      const resp = await fetchWithTimeout(`${origin}${path}`, 3500, credentials);
      if (resp.ok) {
        const blob = await resp.blob();
        if (await validateIconBlob(blob)) {
          return { status: 'found', blob };
        }
        // Valid CORS HTTP 200 (e.g. SPA HTML fallback) -> safe to try next icon path
        continue;
      }
      if (resp.status === 400 || resp.status === 401 || resp.status === 403) {
        // Likely mTLS / auth rejection on anonymous probe
        return { status: 'needs_credentials' };
      }
      // 404 / 405 with valid CORS -> try next candidate path
    } catch (err) {
      // AbortError = timeout; TypeError = CORS policy block or TLS handshake failure.
      // Stop immediately for this credentials mode instead of repeating identical errors.
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      return { status: isAbort ? 'blocked_or_missing' : 'needs_credentials' };
    }
  }
  return { status: 'blocked_or_missing' };
}

/**
 * Attempts to fetch a genuine high-res favicon via the visiting user's browser network
 * (only for origins unreachable from the server, e.g. blocked or internal/mTLS sites).
 * Deliberately avoids aggregators like icon.horse that return HTTP 200 synthetic letter-tile
 * placeholders, which would otherwise poison the permanent server cache.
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

  // 1. Direct origin probe first (always prefers the site's own icon).
  //    - Same-origin: use 'same-origin'
  //    - Cross-origin: try 'omit' FIRST (succeeds cleanly on origins returning Access-Control-Allow-Origin: *,
  //      which browsers forbid under credentials: 'include'), and only escalate to 'include' if rejected.
  if (typeof window !== 'undefined' && origin === window.location.origin) {
    const sameRes = await probeOriginPaths(origin, 'same-origin');
    if (sameRes.status === 'found') return sameRes.blob;
  } else {
    const omitRes = await probeOriginPaths(origin, 'omit');
    if (omitRes.status === 'found') {
      return omitRes.blob;
    }
    if (omitRes.status === 'needs_credentials') {
      const credRes = await probeOriginPaths(origin, 'include');
      if (credRes.status === 'found') {
        return credRes.blob;
      }
    }
  }

  // 2. Fallback to strict 404-on-miss CORS provider (unavatar ?fallback=false never synthesizes letter blocks)
  if (!hasCustomPort) {
    const strictPublicUrls = [
      `https://unavatar.io/${encodeURIComponent(host)}?fallback=false`,
    ];
    for (const url of strictPublicUrls) {
      try {
        const resp = await fetchWithTimeout(url, 3800, 'omit');
        if (!resp.ok) continue;
        const blob = await resp.blob();
        if (await validateIconBlob(blob)) {
          return blob;
        }
      } catch {
        // Ignore unreachable third-party provider.
      }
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
  if (inFlightOrigins.has(origin)) {
    return false;
  }
  if (!force && isOriginInCooldown(origin)) {
    return false;
  }

  inFlightOrigins.add(origin);
  attemptedOrigins.add(origin);
  try {
    const blob = await fetchFaviconBlobViaBrowser(targetUrl);
    if (!blob) {
      markOriginCooldown(origin);
      return false;
    }
    await api.uploadFaviconCache(targetUrl, blob);
    clearOriginCooldown(origin);
    clearOriginDirect(targetUrl);
    clearResolvedIcon(targetUrl);
    bumpFaviconCacheVersion(targetUrl);
    return true;
  } catch {
    markOriginCooldown(origin);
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
  if (!canWrite || bookmarks.length === 0 || batchInFlight) return;

  const autoUrls: string[] = [];
  const seenOrigins = new Set<string>();
  for (const b of bookmarks) {
    if (b.type !== 'link') continue;
    if (b.icon_type && b.icon_type !== 'auto') continue;
    const origin = normalizeOrigin(b.url);
    if (!origin || seenOrigins.has(origin) || isOriginInCooldown(origin)) continue;
    seenOrigins.add(origin);
    autoUrls.push(b.url);
  }
  if (autoUrls.length === 0) return;

  batchInFlight = true;
  try {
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
  } finally {
    batchInFlight = false;
  }
}
