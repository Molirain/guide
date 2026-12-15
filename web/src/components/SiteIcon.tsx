import { useEffect, useMemo, useState } from 'react';
import { getFaviconCacheVersion, subscribeFaviconCache } from '@/lib/faviconSync';

interface SiteIconProps {
  title: string;
  url: string;
  iconType?: 'auto' | 'url' | 'upload' | 'lucide' | 'text';
  iconValue?: string;
  size?: 'lg' | 'md' | 'sm';
  className?: string;
}

// Restrained, low-saturation alpine/Nordic deterministic fallback swatches
const MONOGRAM_SWATCHES = [
  { bg: 'rgba(124, 156, 191, 0.28)', fg: '#a9caee' },
  { bg: 'rgba(98, 195, 157, 0.24)', fg: '#86d9b8' },
  { bg: 'rgba(237, 191, 130, 0.24)', fg: '#edbf82' },
  { bg: 'rgba(163, 184, 204, 0.26)', fg: '#cfe0f0' },
  { bg: 'rgba(148, 163, 184, 0.26)', fg: '#cbd5e1' },
  { bg: 'rgba(129, 178, 154, 0.24)', fg: '#a3d9be' },
  { bg: 'rgba(188, 146, 90, 0.26)', fg: '#f0cc97' },
  { bg: 'rgba(122, 148, 180, 0.28)', fg: '#b8d0ee' },
];

function hashCode(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function parseUrlParts(rawUrl: string): { origin: string; host: string; hasCustomPort: boolean } {
  try {
    const normalized = rawUrl.includes('://') ? rawUrl.trim() : `https://${rawUrl.trim()}`;
    const u = new URL(normalized);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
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

/**
 * Multi-tier zero-white-box icon component:
 * 1. Custom uploaded / URL icon
 * 2. Backend permanent disk cache /api/v1/favicon?url=... (auto-populated by visiting browser sync or backend mTLS)
 * 3. Direct browser <img> probes to origin (preserves custom ports, sends mTLS client certs silently, ignores CORS)
 * 4. Public fallback icon providers on standard ports (Google S2 -> Icon Horse -> DuckDuckGo)
 * 5. First-character monogram swatch (also shown seamlessly while loading so icons never appear blank/white)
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
      list.push(custom);
    }
    const cleanUrl = url.trim();
    if (cleanUrl) {
      const verSuffix = cacheVersion > 0 ? `&v=${cacheVersion}` : '';
      list.push(`/api/v1/favicon?url=${encodeURIComponent(cleanUrl)}${verSuffix}`);

      const { origin, host, hasCustomPort } = parseUrlParts(cleanUrl);
      // Direct browser <img> hits preserve custom ports (e.g. :8443), attach browser mTLS
      // client certificates automatically (e.g. Win11 AutoSelectCertificateForUrls), and bypass CORS.
      if (origin) {
        list.push(`${origin}/favicon.ico`);
        list.push(`${origin}/favicon.svg`);
        list.push(`${origin}/favicon.png`);
        list.push(`${origin}/logo.png`);
        list.push(`${origin}/logo.svg`);
        list.push(`${origin}/apple-touch-icon.png`);
        list.push(`${origin}/images/favicon-32x32.png`);
      }

      // Public third-party icon aggregators only support standard 80/443 public domains.
      // Intentionally omit icon.horse because it returns HTTP 200 synthetic gray letter squares on misses.
      if (host && !hasCustomPort) {
        list.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
        list.push(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(host)}.ico`);
      }
    }
    return list;
  }, [url, iconType, iconValue, cacheVersion]);

  const [tierIdx, setTierIdx] = useState(0);
  const [imgLoaded, setImgLoaded] = useState(false);

  useEffect(() => {
    setTierIdx(0);
    setImgLoaded(false);
  }, [candidates]);

  const sizeClass =
    size === 'sm'
      ? 'w-4 h-4 rounded-[4px] text-[9px]'
      : size === 'lg'
        ? 'w-9 h-9 rounded-lg text-[16px]'
        : 'w-7 h-7 rounded-md text-[13px]';

  const currentSrc = tierIdx < candidates.length ? candidates[tierIdx] : null;
  const label = (title.trim() || parseUrlParts(url).host || '?').charAt(0).toUpperCase();
  const swatch = MONOGRAM_SWATCHES[hashCode(title + url) % MONOGRAM_SWATCHES.length];

  const advanceTier = () => {
    setImgLoaded(false);
    setTierIdx((prev) => prev + 1);
  };

  return (
    <span className={`relative inline-flex items-center justify-center shrink-0 select-none ${sizeClass} ${className}`}>
      {/* Always show monogram underlay until the real icon has decoded cleanly -> never renders a blank/white box */}
      {!imgLoaded && (
        <span
          className={`w-full h-full inline-flex items-center justify-center font-semibold ${sizeClass}`}
          style={{
            backgroundColor: swatch.bg,
            color: swatch.fg,
          }}
        >
          {label}
        </span>
      )}

      {currentSrc && (
        <img
          key={currentSrc}
          src={currentSrc}
          alt={title}
          decoding="async"
          draggable={false}
          onLoad={(e) => {
            const w = e.currentTarget.naturalWidth;
            const h = e.currentTarget.naturalHeight;
            if (w === 0 || h === 0) {
              advanceTier();
              return;
            }
            // Google S2 returns a 16x16 generic default globe when a domain is unindexed even with sz=128.
            if (currentSrc.includes('google.com/s2/favicons') && w <= 16 && h <= 16) {
              advanceTier();
              return;
            }
            setImgLoaded(true);
          }}
          onError={advanceTier}
          className={`${imgLoaded ? 'w-full h-full opacity-100' : 'absolute inset-0 w-full h-full opacity-0'} fg-site-icon-img object-contain select-none transition-opacity duration-150`}
        />
      )}
    </span>
  );
}
