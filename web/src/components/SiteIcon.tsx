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

function extractHost(rawUrl: string): string {
  try {
    const normalized = rawUrl.includes('://') ? rawUrl : `https://${rawUrl}`;
    return new URL(normalized).hostname;
  } catch {
    return '';
  }
}

/**
 * Multi-tier zero-white-box icon component:
 * 1. Custom uploaded / URL icon
 * 2. Backend permanent disk cache /api/v1/favicon?url=... (auto-populated by visiting browser sync!)
 * 3. Browser-side fallback icon providers (Google S2 -> Icon Horse -> DuckDuckGo)
 * 4. First-character monogram swatch (also shown seamlessly while loading so icons never appear blank/white)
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
      const host = extractHost(cleanUrl);
      if (host) {
        list.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
        list.push(`https://icon.horse/icon/${encodeURIComponent(host)}`);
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
  const label = (title.trim() || extractHost(url) || '?').charAt(0).toUpperCase();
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
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth === 0 || e.currentTarget.naturalHeight === 0) {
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
