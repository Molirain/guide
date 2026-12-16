const versionMap = new Map<string, number>();
const missingOrigins = new Set<string>();
const listeners = new Set<() => void>();
let globalEpoch = 0;

/**
 * Validates that a hostname is a genuine fetchable domain/IP (prevents partial keystroke spam
 * while typing a bookmark URL).
 */
export function isValidFetchableHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  if (!h || h.length > 253) return false;
  if (h === 'localhost') return true;
  if (h.startsWith('[') && h.endsWith(']')) {
    return /^[0-9a-f:]+$/i.test(h.slice(1, -1));
  }
  if (!h.includes('.') || h.startsWith('.') || h.endsWith('.') || h.includes('..')) {
    return false;
  }
  if (!/^[a-z0-9.-]+$/i.test(h)) {
    return false;
  }
  const labels = h.split('.');
  const tld = labels[labels.length - 1];
  const isIPv4 = labels.length === 4 && labels.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
  return isIPv4 || tld.length >= 2;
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

function notifyListeners() {
  for (const fn of listeners) {
    fn();
  }
}

export function subscribeFaviconCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getFaviconCacheVersion(rawUrl: string): number {
  const origin = normalizeOrigin(rawUrl);
  if (!origin) return globalEpoch;
  return globalEpoch * 1000 + (versionMap.get(origin) ?? 0);
}

export function isOriginKnownMissing(rawUrl: string): boolean {
  const origin = normalizeOrigin(rawUrl);
  return origin ? missingOrigins.has(origin) : false;
}

export function markOriginMissing(rawUrl: string): void {
  const origin = normalizeOrigin(rawUrl);
  if (origin) {
    missingOrigins.add(origin);
  }
}

export function clearOriginMissing(rawUrl: string): void {
  const origin = normalizeOrigin(rawUrl);
  if (origin) {
    missingOrigins.delete(origin);
  }
}

export function bumpFaviconCacheVersion(rawUrl: string): void {
  const origin = normalizeOrigin(rawUrl);
  if (!origin) return;
  missingOrigins.delete(origin);
  versionMap.set(origin, (versionMap.get(origin) ?? 0) + 1);
  notifyListeners();
}

export function bumpAllFaviconCacheVersions(): void {
  missingOrigins.clear();
  globalEpoch += 1;
  notifyListeners();
}

export function clearAllFaviconHints(): void {
  missingOrigins.clear();
  try {
    window.localStorage.removeItem('fg_direct_icon_origins_v1');
    window.localStorage.removeItem('fg_resolved_icon_cache_v1');
    window.sessionStorage.removeItem('fg_favicon_sync_cooldown_v1');
  } catch {
    // Ignore storage errors.
  }
}
