import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';

export function WallpaperLayer() {
  const wallpaper = useAppStore((s) => s.config.wallpaper);
  const bingWallpapers = useAppStore((s) => s.bingWallpapers);

  const targetUrl = useMemo(() => {
    if (wallpaper.mode === 'custom' || wallpaper.mode === 'url') {
      if (wallpaper.selected_url) return wallpaper.selected_url;
    }
    if (!wallpaper.bing_auto_rotate && wallpaper.selected_url) {
      return wallpaper.selected_url;
    }
    const today = bingWallpapers[0];
    return today?.uhd_url || today?.url || wallpaper.selected_url || '';
  }, [wallpaper.mode, wallpaper.bing_auto_rotate, wallpaper.selected_url, bingWallpapers]);

  // Double-buffer cross-fade state so switching wallpapers never flashes blank/white.
  const [layers, setLayers] = useState<[string, string]>(() => [targetUrl, '']);
  const [activeSlot, setActiveSlot] = useState<0 | 1>(0);
  const currentShownRef = useRef<string>(targetUrl);

  useEffect(() => {
    if (!targetUrl || targetUrl === currentShownRef.current) return;

    let cancelled = false;
    const img = new Image();
    img.decoding = 'async';
    img.src = targetUrl;

    const commit = () => {
      if (cancelled) return;
      currentShownRef.current = targetUrl;
      setActiveSlot((prevSlot) => {
        const nextSlot: 0 | 1 = prevSlot === 0 ? 1 : 0;
        setLayers((prevLayers) => {
          const copy: [string, string] = [prevLayers[0], prevLayers[1]];
          copy[nextSlot] = targetUrl;
          return copy;
        });
        return nextSlot;
      });
    };

    if (img.complete) {
      commit();
    } else {
      img.onload = commit;
      img.onerror = () => {
        // Keep current wallpaper rather than breaking to blank.
      };
    }

    return () => {
      cancelled = true;
    };
  }, [targetUrl]);

  return (
    <div className="fixed inset-0 z-0 overflow-hidden pointer-events-none select-none" aria-hidden="true">
      {/* Calm alpine fallback backdrop if offline before first wallpaper arrives */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse at 50% 15%, rgba(65, 97, 129, 0.32) 0%, rgba(15, 20, 26, 0.96) 72%)',
        }}
      />

      {/* Wallpaper Buffer Layer A & B with smooth cross-fade and GPU CSS-variable blur */}
      {layers.map((src, idx) =>
        src ? (
          <div
            key={idx}
            className="absolute inset-0 bg-cover bg-center bg-no-repeat will-change-[opacity,filter]"
            style={{
              backgroundImage: `url("${src}")`,
              opacity: activeSlot === idx ? 1 : 0,
              transition: 'opacity 520ms cubic-bezier(0.25, 0.1, 0.25, 1)',
              filter: 'blur(var(--fg-wallpaper-blur, 0px))',
              transform: 'scale(1.06)',
            }}
          />
        ) : null,
      )}

      {/* User-adjustable dim scrim bound directly to --fg-wallpaper-dim */}
      <div
        className="absolute inset-0"
        style={{
          backgroundColor: 'var(--fg-bg)',
          opacity: 'var(--fg-wallpaper-dim, 0.32)',
        }}
      />

      {/* Protective top/bottom gradient vignette ensuring contrast over bright & dark wallpapers */}
      <div
        className="absolute inset-0"
        style={{
          background: 'var(--fg-vignette-gradient)',
        }}
      />
    </div>
  );
}
