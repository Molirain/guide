import { useEffect, useRef } from 'react';
import { WallpaperLayer } from '@/components/WallpaperLayer';
import { TopStatusBar } from '@/components/TopStatusBar';
import { HeroClock } from '@/components/HeroClock';
import { SearchBar } from '@/components/SearchBar';
import { BookmarkGrid } from '@/components/BookmarkGrid';
import { ProductivityDock } from '@/components/ProductivityDock';
import { FolderModal } from '@/components/FolderModal';
import { TelemetryModal } from '@/components/TelemetryModal';
import { SettingsDrawer } from '@/components/SettingsDrawer';
import { BookmarkWidgetModal } from '@/components/BookmarkWidgetModal';
import { AuthModal } from '@/components/AuthModal';
import { Toast } from '@/components/Toast';
import { useTelemetrySocket } from '@/hooks/useTelemetrySocket';
import { useGlobalHotkeys } from '@/hooks/useGlobalHotkeys';
import { applyAppearanceConfig, attachSystemThemeListener } from '@/lib/appearance';
import { useAppStore } from '@/store/useAppStore';

export function App() {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const config = useAppStore((s) => s.config);
  const zenMode = useAppStore((s) => s.zenMode);
  const hydrateFromServer = useAppStore((s) => s.hydrateFromServer);

  // Sync CSS variables immediately from hydrated SWR snapshot & follow OS theme
  useEffect(() => {
    applyAppearanceConfig(config);
  }, [config]);

  useEffect(() => {
    const detachTheme = attachSystemThemeListener();
    void hydrateFromServer();
    return detachTheme;
  }, [hydrateFromServer]);

  useTelemetrySocket();
  useGlobalHotkeys(searchInputRef);

  return (
    <div className="relative min-h-dvh w-full overflow-x-hidden flex flex-col">
      {/* Full-Bleed Dual-Layer Cross-Fade Wallpaper + Dynamic Blur/Dim/Vignette */}
      <WallpaperLayer />

      {/* Main Content Stage */}
      <div className="relative z-10 flex-1 flex flex-col">
        <TopStatusBar />

        <main
          className={`flex-1 flex flex-col items-center w-full max-w-[1200px] mx-auto px-4 pb-28 transition-all duration-300 ${
            zenMode ? 'justify-center -mt-10' : 'justify-start pt-10 sm:pt-14'
          }`}
        >
          <section className="w-full flex flex-col items-center">
            <HeroClock />
            <SearchBar inputRef={searchInputRef} />
          </section>

          <BookmarkGrid />
        </main>
      </div>

      {/* Bottom-Right Collapsible Pomodoro & Todo/Notes Dock */}
      <ProductivityDock />

      {/* Glassmorphism Overlays & Slide-Over Drawer */}
      <FolderModal />
      <TelemetryModal />
      <SettingsDrawer />
      <BookmarkWidgetModal />
      <AuthModal />
      <Toast />
    </div>
  );
}

export default App;
