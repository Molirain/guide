import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getFaviconCacheVersion,
  isOriginKnownMissing,
  isValidFetchableHost,
  markOriginMissing,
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

const MONOGRAM_SWATCH_COUNT = 8;

function hashCode(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function parseUrlParts(rawUrl: string): { origin: string; host: string } {
  try {
    const trimmed = rawUrl.trim();
    if (!trimmed) return { origin: '', host: '' };
    const normalized = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
    const u = new URL(normalized);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { origin: '', host: '' };
    }
    if (!isValidFetchableHost(u.hostname)) {
      return { origin: '', host: '' };
    }
    return {
      origin: `${u.protocol}//${u.host}`,
      host: u.hostname,
    };
  } catch {
    return { origin: '', host: '' };
  }
}

let sharedInspectCanvas: HTMLCanvasElement | null = null;

/**
 * Inspects same-origin loaded images (/api/v1/favicon and uploaded icons) on a 24x24 offscreen canvas:
 * - 'blank': 100% transparent or uniform solid-white empty placeholder -> reject so monogram renders
 * - 'white-only': monochrome white emblem on transparent canvas -> apply dark ink filter in Light Mode
 */
function inspectLoadedImage(img: HTMLImageElement): 'ok' | 'blank' | 'white-only' {
  try {
    if (typeof document === 'undefined') return 'ok';
    if (!sharedInspectCanvas) {
      sharedInspectCanvas = document.createElement('canvas');
      sharedInspectCanvas.width = 24;
      sharedInspectCanvas.height = 24;
    }
    const ctx = sharedInspectCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return 'ok';
    ctx.clearRect(0, 0, 24, 24);
    ctx.drawImage(img, 0, 0, 24, 24);
    const pixels = ctx.getImageData(0, 0, 24, 24).data;
    let visible = 0;
    let transparent = 0;
    let nonWhiteVisible = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const a = pixels[i + 3];
      if (a >= 20) {
        visible++;
        if (pixels[i] < 238 || pixels[i + 1] < 238 || pixels[i + 2] < 238) {
          nonWhiteVisible++;
        }
      } else {
        transparent++;
      }
    }
    if (visible <= 2) return 'blank';
    if (transparent === 0 && nonWhiteVisible === 0) return 'blank';
    if (transparent > 0 && nonWhiteVisible === 0) return 'white-only';
    return 'ok';
  } catch {
    return 'ok';
  }
}

/**
 * Clean zero-noise icon component:
 * 1. Explicit custom icon URL or uploaded image
 * 2. Local backend cache (/api/v1/favicon?url=..., populated live by FocusGuide Companion extension)
 * 3. Theme-calibrated high-contrast monogram fallback (zero third-party probes, zero CORS spam)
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

  const iconSrc = useMemo(() => {
    const custom = iconValue.trim();
    if ((iconType === 'url' || iconType === 'upload') && custom) {
      return custom;
    }

    const cleanUrl = url.trim();
    if (!cleanUrl) return null;
    const { origin } = parseUrlParts(cleanUrl);
    if (!origin) return null;

    // Skip repeated 404 requests within the same session until extension pushes favicon_updated.
    if (isOriginKnownMissing(cleanUrl)) {
      return null;
    }

    const verSuffix = cacheVersion > 0 ? `&v=${cacheVersion}` : '';
    return `/api/v1/favicon?url=${encodeURIComponent(origin)}${verSuffix}`;
  }, [url, iconType, iconValue, cacheVersion]);

  const srcKey = iconSrc || '';
  const [loadState, setLoadState] = useState<{
    key: string;
    loaded: boolean;
    failed: boolean;
    whiteOnly: boolean;
  }>({
    key: srcKey,
    loaded: false,
    failed: false,
    whiteOnly: false,
  });

  const imgLoaded = loadState.key === srcKey ? loadState.loaded : false;
  const imgFailed = loadState.key === srcKey ? loadState.failed : false;
  const isWhiteOnlyLogo = loadState.key === srcKey ? loadState.whiteOnly : false;
  const activeSrc = iconSrc && !imgFailed ? iconSrc : null;

  useEffect(() => {
    if (!activeSrc) return;
    const img = imgRef.current;
    if (img && img.complete && img.getAttribute('src') === activeSrc) {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (w > 0 && h > 0) {
        const verdict = inspectLoadedImage(img);
        if (verdict === 'blank') {
          if (iconType !== 'url' && iconType !== 'upload') {
            markOriginMissing(url);
          }
          setLoadState({ key: srcKey, loaded: false, failed: true, whiteOnly: false });
          return;
        }
        setLoadState({ key: srcKey, loaded: true, failed: false, whiteOnly: verdict === 'white-only' });
      }
    }
  }, [activeSrc, srcKey, iconType, url]);

  const sizeClass =
    size === 'sm'
      ? 'w-4 h-4 rounded-[4px] text-[9px]'
      : size === 'lg'
        ? 'w-9 h-9 rounded-lg text-[16px]'
        : 'w-7 h-7 rounded-md text-[13px]';

  const label = (title.trim() || parseUrlParts(url).host || '?').charAt(0).toUpperCase();
  const swatchIdx = hashCode(title + url) % MONOGRAM_SWATCH_COUNT;

  const handleFail = () => {
    if (iconType !== 'url' && iconType !== 'upload') {
      markOriginMissing(url);
    }
    setLoadState({ key: srcKey, loaded: false, failed: true, whiteOnly: false });
  };

  return (
    <span className={`relative inline-flex items-center justify-center shrink-0 select-none ${sizeClass} ${className}`}>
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

      {activeSrc && (
        <img
          ref={imgRef}
          key={activeSrc}
          src={activeSrc}
          alt={title}
          decoding="async"
          draggable={false}
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth === 0 || img.naturalHeight === 0) {
              handleFail();
              return;
            }
            const verdict = inspectLoadedImage(img);
            if (verdict === 'blank') {
              handleFail();
              return;
            }
            setLoadState({
              key: srcKey,
              loaded: true,
              failed: false,
              whiteOnly: verdict === 'white-only',
            });
          }}
          onError={handleFail}
          className={`${imgLoaded ? 'w-full h-full opacity-100' : 'absolute inset-0 w-full h-full opacity-0'} ${isWhiteOnlyLogo ? 'fg-site-icon-white-logo' : ''} fg-site-icon-img object-contain select-none transition-opacity duration-150`}
        />
      )}
    </span>
  );
}
