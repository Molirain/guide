export interface OfflineCacheStatus {
  supported: boolean;
  active: boolean;
  persisted: boolean;
  buildId: string;
  shellCount: number;
  mediaCount: number;
  faviconCount: number;
  usageBytes: number | null;
  quotaBytes: number | null;
}

type UpdateHandler = (info: { buildId?: string }) => void;

let registered = false;
let initialControllerExists = false;
let updateNotified = false;

/**
 * Registers FocusGuide's Service Worker in production builds and requests persistent browser storage
 * so the App Shell, wallpapers, favicons, and fonts load directly from local SSD in <10ms.
 */
export function registerFocusGuideSW(onAppUpdated?: UpdateHandler): void {
  if (typeof window === 'undefined' || registered) return;
  registered = true;

  // Guard against stale chunk hashes if an open tab triggers a lazy import right after a Docker upgrade.
  window.addEventListener('vite:preloadError', () => {
    const key = 'fg_chunk_reload_guard';
    const last = Number(window.sessionStorage.getItem(key) || '0');
    if (Date.now() - last > 15_000) {
      window.sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  });

  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
    return;
  }

  // Ask the browser to exempt FocusGuide's Cache Storage & localStorage from automatic LRU eviction.
  if (navigator.storage?.persist) {
    void navigator.storage.persist().catch(() => {});
  }

  initialControllerExists = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'FG_APP_UPDATED' || (msg.type === 'FG_SW_ACTIVATED' && initialControllerExists)) {
      if (updateNotified) return;
      updateNotified = true;
      onAppUpdated?.({ buildId: typeof msg.buildId === 'string' ? msg.buildId : undefined });
    }
  });

  const doRegister = async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      });

      // Periodically check for a newly deployed frontend bundle while a tab stays open long-term.
      const checkUpdate = () => {
        if (document.visibilityState === 'visible') {
          void reg.update().catch(() => {});
        }
      };
      window.setInterval(checkUpdate, 30 * 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          void reg.update().catch(() => {});
        }
      });
    } catch {
      // Ignore registration failure on unsupported/insecure contexts.
    }
  };

  if (document.readyState === 'complete') {
    void doRegister();
  } else {
    window.addEventListener('load', () => void doRegister(), { once: true });
  }
}

async function querySWMessage<T>(payload: Record<string, unknown>, timeoutMs = 2000): Promise<T | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  const controller = navigator.serviceWorker.controller;
  if (!controller) return null;

  return new Promise<T | null>((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => resolve(null), timeoutMs);
    channel.port1.onmessage = (event) => {
      window.clearTimeout(timer);
      resolve(event.data as T);
    };
    try {
      controller.postMessage(payload, [channel.port2]);
    } catch {
      window.clearTimeout(timer);
      resolve(null);
    }
  });
}

export async function getOfflineCacheStatus(): Promise<OfflineCacheStatus> {
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'caches' in window;
  const base: OfflineCacheStatus = {
    supported,
    active: false,
    persisted: false,
    buildId: '',
    shellCount: 0,
    mediaCount: 0,
    faviconCount: 0,
    usageBytes: null,
    quotaBytes: null,
  };
  if (!supported) return base;

  base.active = Boolean(navigator.serviceWorker.controller);

  try {
    if (navigator.storage?.persisted) {
      base.persisted = await navigator.storage.persisted();
    }
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number') base.usageBytes = est.usage;
      if (typeof est.quota === 'number') base.quotaBytes = est.quota;
    }
  } catch {
    // Ignore estimate errors.
  }

  if (base.active) {
    const swInfo = await querySWMessage<{
      buildId?: string;
      shellCount?: number;
      mediaCount?: number;
      faviconCount?: number;
    }>({ type: 'FG_GET_STATUS' });
    if (swInfo) {
      base.buildId = swInfo.buildId || '';
      base.shellCount = swInfo.shellCount || 0;
      base.mediaCount = swInfo.mediaCount || 0;
      base.faviconCount = swInfo.faviconCount || 0;
    }
  }

  return base;
}

/**
 * Purges only FocusGuide's favicon cache bucket (keeping App Shell and wallpapers intact).
 */
export async function clearFaviconOfflineCache(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await querySWMessage({ type: 'FG_CLEAR_FAVICON_CACHE' }, 1500);
  } catch {
    // Fallback below.
  }
  if ('caches' in window) {
    try {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith('fg-favicons-')).map((n) => caches.delete(n)));
    } catch {
      // Ignore cleanup errors.
    }
  }
}

/**
 * Purges all FocusGuide Service Worker Cache Storage buckets (keeping server data intact)
 * and unregisters/reloads cleanly.
 */
export async function clearAllOfflineCaches(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await querySWMessage({ type: 'FG_CLEAR_CACHES' }, 1500);
  } catch {
    // Fallback to direct CacheStorage cleanup below.
  }
  if ('caches' in window) {
    try {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith('fg-')).map((n) => caches.delete(n)));
    } catch {
      // Ignore cleanup errors.
    }
  }
  if ('serviceWorker' in navigator) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => {})));
    } catch {
      // Ignore update errors.
    }
  }
}
