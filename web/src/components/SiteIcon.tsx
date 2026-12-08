import { useEffect, useMemo, useState } from 'react';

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
 * 4-tier anti-broken-image icon component:
 * 1. Custom uploaded / URL icon
 * 2. Backend cached /api/v1/favicon?url=...
 * 3. External fallback favicon service
 * 4. First-character monogram on a deterministic muted surface swatch
 */
export function SiteIcon({
  title,
  url,
  iconType = 'auto',
  iconValue = '',
  size = 'md',
  className = '',
}: SiteIconProps) {
  const candidates = useMemo(() => {
    const list: string[] = [];
    const custom = iconValue.trim();
    if ((iconType === 'url' || iconType === 'upload') && custom) {
      list.push(custom);
    }
    const cleanUrl = url.trim();
    if (cleanUrl) {
      list.push(`/api/v1/favicon?url=${encodeURIComponent(cleanUrl)}`);
      const host = extractHost(cleanUrl);
      if (host) {
        list.push(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(host)}.ico`);
      }
    }
    return list;
  }, [url, iconType, iconValue]);

  const [tierIdx, setTierIdx] = useState(0);

  useEffect(() => {
    setTierIdx(0);
  }, [candidates]);

  const sizeClass =
    size === 'sm'
      ? 'w-4 h-4 rounded-[4px] text-[9px]'
      : size === 'lg'
        ? 'w-9 h-9 rounded-lg text-[16px]'
        : 'w-7 h-7 rounded-md text-[13px]';

  const currentSrc = tierIdx < candidates.length ? candidates[tierIdx] : null;

  if (currentSrc) {
    return (
      <img
        src={currentSrc}
        alt={title}
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setTierIdx((prev) => prev + 1)}
        className={`${sizeClass} fg-site-icon-img object-contain select-none ${className}`}
      />
    );
  }

  const label = (title.trim() || extractHost(url) || '?').charAt(0).toUpperCase();
  const swatch = MONOGRAM_SWATCHES[hashCode(title + url) % MONOGRAM_SWATCHES.length];

  return (
    <span
      className={`${sizeClass} inline-flex items-center justify-center font-semibold select-none shrink-0 ${className}`}
      style={{
        backgroundColor: swatch.bg,
        color: swatch.fg,
      }}
    >
      {label}
    </span>
  );
}
