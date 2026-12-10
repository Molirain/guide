import { Suspense, lazy, useEffect, useRef } from 'react';
import { WallpaperLayer } from '@/components/WallpaperLayer';
import { TopStatusBar } from '@/components/TopStatusBar';
import { HeroClock } from '@/components/HeroClock';
import { SearchBar } from '@/components/SearchBar';
import { BookmarkGrid } from '@/components/BookmarkGrid';
import { ProductivityDock } from '@/components/ProductivityDock';
import { Toast } from '@/components/Toast';
import { useTelemetrySocket } from '@/hooks/useTelemetrySocket';
import { useGlobalHotkeys } from '@/hooks/useGlobalHotkeys';
import { applyAppearanceConfig, attachSystemThemeListener } from '@/lib/appearance';
import { syncMissingFavicons } from '@/lib/faviconSync';
import { useAppStore } from '@/store/useAppStore';

// Code-split secondary drawers & modals so initial New Tab bundle stays ultra-light
const FolderModal = lazy(() =>
  import('@/components/FolderModal').then((m) => ({ default: m.FolderModal })),
);
const TelemetryModal = lazy(() => import('@/components/TelemetryModal'));
const SettingsDrawer = lazy(() =>
  import('@/components/SettingsDrawer').then((m) => ({ default: m.SettingsDrawer })),
);
const BookmarkWidgetModal = lazy(() =>
  import('@/components/BookmarkWidgetModal').then((m) => ({ default: m.BookmarkWidgetModal })),
);
const AuthModal = lazy(() =>
  import('@/components/AuthModal').then((m) => ({ default: m.AuthModal })),
);

export function App() {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const config = useAppStore((s) => s.config);
  const bookmarks = useAppStore((s) => s.bookmarks);
  const authStatus = useAppStore((s) => s.authStatus);
  const zenMode = useAppStore((s) => s.zenMode);
  const openFolderId = useAppStore((s) => s.openFolderId);
  const telemetryModalOpen = useAppStore((s) => s.telemetryModalOpen);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const bookmarkModalOpen = useAppStore((s) => s.bookmarkModal.open);
  const authModalOpen = useAppStore((s) => s.authModalOpen);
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

  // Silently heal missing server favicon caches (e.g. sites blocked from server) using visitor's browser network
  useEffect(() => {
    const canWrite = !authStatus.auth_required || authStatus.authenticated;
    if (!canWrite || bookmarks.length === 0) return;
    const timer = window.setTimeout(() => {
      void syncMissingFavicons(bookmarks, canWrite);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [bookmarks, authStatus.auth_required, authStatus.authenticated]);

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
          className={`flex-1 flex flex-col items-center w-full mx-auto px-4 pb-28 transition-all duration-300 ${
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

      {/* On-demand Lazy-Loaded Glassmorphism Overlays & Slide-Over Drawer */}
      <Suspense fallback={null}>
        {openFolderId && <FolderModal />}
        {telemetryModalOpen && <TelemetryModal />}
        {settingsOpen && <SettingsDrawer />}
        {bookmarkModalOpen && <BookmarkWidgetModal />}
        {authModalOpen && <AuthModal />}
      </Suspense>
      <Toast />
    </div>
  );
}

export default App;
