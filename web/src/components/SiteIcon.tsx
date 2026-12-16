import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getFaviconCacheVersion,
  getResolvedIcon,
  isOriginDirect,
  isValidFetchableHost,
  markOriginDirect,
  rememberNoIcon,
  rememberResolvedIcon,
  subscribeFaviconCache,
} from '@/lib/faviconSync';

interface SiteIconProps {
  title: string;
  url: string;
  iconType?: 'auto' | 'direct' | 'url' | 'upload' | 'lucide' | 'text';
  iconValue?: string;
  size?: 'lg' | 'md' | 'sm';
  className?: string;
}

// Theme-calibrated Nordic/alpine deterministic fallback swatches (high contrast in both light & dark modes)
const MONOGRAM_SWATCH_COUNT = 8;

function hashCode(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function parseUrlParts(rawUrl: string): { origin: string; host: string; hasCustomPort: boolean } {
  try {
    const trimmed = rawUrl.trim();
    if (!trimmed) return { origin: '', host: '', hasCustomPort: false };
    const normalized = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
    const u = new URL(normalized);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { origin: '', host: '', hasCustomPort: false };
    }
    if (!isValidFetchableHost(u.hostname)) {
      return { origin: '', host: '', hasCustomPort: false };
    }
    const hasCustomPort = Boolean(u.port && u.port !== '80' && u.port !== '443');
    return {
      origin: `${u.protocol}//${u.host}`,
      host: u.hostname,
      hasCustomPort,
    };
  } catch {
    return { origin: '', host: '', hasCustomPort: false };
  }
}

function isGoogleFallbackGlobe(src: string | null, w: number, h: number): boolean {
  return Boolean(src && src.includes('google.com/s2/favicons') && w <= 16 && h <= 16);
}

function appendUnique(list: string[], value: string) {
  if (value && !list.includes(value)) {
    list.push(value);
  }
}

/**
 * Multi-tier zero-white-box icon component with persistent resolved-URL caching:
 * 1. Custom uploaded / URL icon
 * 2. Previously resolved winning icon URL (0ms instant hit across grid, folders, edit modal, and F5!)
 *    or 24h negative cache for icon-less origins (stops repeated 404 console spam)
 * 3. Class 1 (Server-managed): Backend /api/v1/favicon (HTML <link rel="icon">, refreshed weekly)
 * 4. Class 2 (Browser-direct): Direct origin <img> probes (preserves custom ports & Win11 mTLS certs)
 * 5. Public fallback aggregators on standard ports (Google S2 rejecting 16x16 globe -> DuckDuckGo)
 * 6. High-contrast theme-aware monogram badge
 */
export function SiteIcon({
  title,
  url,
  iconType = 'auto',
  iconValue = '',
  size = 'md',
  className = '',
}: SiteIconProps) {
  const [cacheVersion, setCacheVersion] = useState(() => getFaviconCacheVersion(url));
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    setCacheVersion(getFaviconCacheVersion(url));
    return subscribeFaviconCache(() => {
      const next = getFaviconCacheVersion(url);
      setCacheVersion((prev) => (prev === next ? prev : next));
    });
  }, [url]);

  const candidates = useMemo(() => {
    const list: string[] = [];
    const custom = iconValue.trim();
    if ((iconType === 'url' || iconType === 'upload') && custom) {
      appendUnique(list, custom);
    }

    const cleanUrl = url.trim();
    if (!cleanUrl) return list;

    const { origin, host, hasCustomPort } = parseUrlParts(cleanUrl);
    if (!origin || !host) return list;

    const isAutoOrDirect = iconType === 'auto' || iconType === 'direct';
    const resolved = isAutoOrDirect && cacheVersion === 0 ? getResolvedIcon(cleanUrl) : null;

    // If this site was confirmed to have no icon anywhere within the last 24h, skip all network probes.
    if (resolved?.kind === 'none' && list.length === 0) {
      return list;
    }

    // Put the previously resolved winning URL at tier 0 for instant 0ms rendering everywhere.
    if (resolved?.kind === 'url') {
      const usableInMode = iconType !== 'direct' || !resolved.src.startsWith('/api/v1/favicon');
      if (usableInMode) {
        appendUnique(list, resolved.src);
      }
    }

    const directProbes = [
      `${origin}/favicon.ico`,
      `${origin}/favicon.svg`,
      `${origin}/favicon.png`,
      `${origin}/logo.png`,
      `${origin}/logo.svg`,
      `${origin}/apple-touch-icon.png`,
      `${origin}/images/favicon-32x32.png`,
      `${origin}/static/favicon.ico`,
      `${origin}/luci-static/argon/icon/android-icon-192x192.png`,
      `${origin}/luci-static/argon/favicon.ico`,
    ];

    const verSuffix = cacheVersion > 0 ? `&v=${cacheVersion}` : '';
    const serverProxyUrl = `/api/v1/favicon?url=${encodeURIComponent(cleanUrl)}${verSuffix}`;

    const preferDirect =
      iconType === 'direct' || (iconType === 'auto' && cacheVersion === 0 && isOriginDirect(cleanUrl));

    if (preferDirect) {
      for (const p of directProbes) appendUnique(list, p);
      // Keep serverProxyUrl as final fallback even in 'direct' mode in case server has FAVICON_CLIENT_CERT
      // and the site stores its favicon under a hashed HTML <link rel="icon"> path (e.g. /assets/logo-xxx.png).
      appendUnique(list, serverProxyUrl);
    } else {
      appendUnique(list, serverProxyUrl);
      for (const p of directProbes) appendUnique(list, p);
    }

    if (!hasCustomPort && iconType !== 'direct') {
      appendUnique(list, `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
      appendUnique(list, `https://icons.duckduckgo.com/ip3/${encodeURIComponent(host)}.ico`);
    }

    return list;
  }, [url, iconType, iconValue, cacheVersion]);

  const candidatesKey = candidates.join('\n');
  const [loadState, setLoadState] = useState<{ key: string; tierIdx: number; loaded: boolean }>({
    key: candidatesKey,
    tierIdx: 0,
    loaded: false,
  });

  // Synchronously derive reset state on render whenever candidate list changes (zero effect race).
  const activeTierIdx = loadState.key === candidatesKey ? loadState.tierIdx : 0;
  const imgLoaded = loadState.key === candidatesKey ? loadState.loaded : false;
  const currentSrc = activeTierIdx < candidates.length ? candidates[activeTierIdx] : null;

  // Handle synchronous browser memory-cache hits where `img.complete` is already true immediately after mount.
  useEffect(() => {
    if (!currentSrc) return;
    const img = imgRef.current;
    if (img && img.complete && img.getAttribute('src') === currentSrc) {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (w > 0 && h > 0 && !isGoogleFallbackGlobe(currentSrc, w, h)) {
        setLoadState({ key: candidatesKey, tierIdx: activeTierIdx, loaded: true });
        if (iconType === 'auto' || iconType === 'direct') {
          rememberResolvedIcon(url, currentSrc);
        }
      }
    }
  }, [currentSrc, candidatesKey, activeTierIdx, iconType, url]);

  const sizeClass =
    size === 'sm'
      ? 'w-4 h-4 rounded-[4px] text-[9px]'
      : size === 'lg'
        ? 'w-9 h-9 rounded-lg text-[16px]'
        : 'w-7 h-7 rounded-md text-[13px]';

  const label = (title.trim() || parseUrlParts(url).host || '?').charAt(0).toUpperCase();
  const swatchIdx = hashCode(title + url) % MONOGRAM_SWATCH_COUNT;

  const advanceTier = () => {
    if (iconType === 'auto' && currentSrc && currentSrc.startsWith('/api/v1/favicon?')) {
      markOriginDirect(url);
    }
    const nextIdx = activeTierIdx + 1;
    if (nextIdx >= candidates.length && (iconType === 'auto' || iconType === 'direct')) {
      rememberNoIcon(url);
    }
    setLoadState({ key: candidatesKey, tierIdx: nextIdx, loaded: false });
  };

  return (
    <span className={`relative inline-flex items-center justify-center shrink-0 select-none ${sizeClass} ${className}`}>
      {/* Theme-calibrated high-contrast monogram shown while loading or when a site has no icon */}
      {!imgLoaded && (
        <span
          className={`w-full h-full inline-flex items-center justify-center font-semibold ${sizeClass}`}
          style={{
            backgroundColor: `var(--fg-mono-bg-${swatchIdx})`,
            color: `var(--fg-mono-fg-${swatchIdx})`,
          }}
        >
          {label}
        </span>
      )}

      {currentSrc && (
        <img
          ref={imgRef}
          key={`${candidatesKey}::${activeTierIdx}::${currentSrc}`}
          src={currentSrc}
          alt={title}
          decoding="async"
          draggable={false}
          onLoad={(e) => {
            const w = e.currentTarget.naturalWidth;
            const h = e.currentTarget.naturalHeight;
            if (w === 0 || h === 0 || isGoogleFallbackGlobe(currentSrc, w, h)) {
              advanceTier();
              return;
            }
            if (iconType === 'auto' || iconType === 'direct') {
              rememberResolvedIcon(url, currentSrc);
            }
            setLoadState({ key: candidatesKey, tierIdx: activeTierIdx, loaded: true });
          }}
          onError={advanceTier}
          className={`${imgLoaded ? 'w-full h-full opacity-100' : 'absolute inset-0 w-full h-full opacity-0'} fg-site-icon-img object-contain select-none transition-opacity duration-150`}
        />
      )}
    </span>
  );
}
