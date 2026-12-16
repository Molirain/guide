import { Suspense, lazy, useEffect, useRef } from 'react';
import { RefreshCw } from 'lucide-react';
import { WallpaperLayer } from '@/components/WallpaperLayer';
import { TopStatusBar } from '@/components/TopStatusBar';
import { HeroClock } from '@/components/HeroClock';
import { SearchBar } from '@/components/SearchBar';
import { BookmarkGrid } from '@/components/BookmarkGrid';
import { PlannerDock } from '@/components/PlannerDock';
import { ProductivityDock } from '@/components/ProductivityDock';
import { Toast } from '@/components/Toast';
import { useTelemetrySocket } from '@/hooks/useTelemetrySocket';
import { useGlobalHotkeys } from '@/hooks/useGlobalHotkeys';
import { applyAppearanceConfig, attachSystemThemeListener } from '@/lib/appearance';
import { syncMissingFavicons } from '@/lib/faviconSync';
import { registerFocusGuideSW } from '@/lib/swRegister';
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
const PlannerDetailModal = lazy(() =>
  import('@/components/PlannerDetailModal').then((m) => ({ default: m.PlannerDetailModal })),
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
  const plannerModalOpen = useAppStore((s) => s.plannerModal.open);
  const authModalOpen = useAppStore((s) => s.authModalOpen);
  const appUpdateAvailable = useAppStore((s) => s.appUpdateAvailable);
  const setAppUpdateAvailable = useAppStore((s) => s.setAppUpdateAvailable);
  const hydrateFromServer = useAppStore((s) => s.hydrateFromServer);

  // Sync CSS variables immediately from hydrated SWR snapshot & follow OS theme
  useEffect(() => {
    applyAppearanceConfig(config);
  }, [config]);

  useEffect(() => {
    const detachTheme = attachSystemThemeListener();
    void hydrateFromServer(false);
    registerFocusGuideSW(() => {
      setAppUpdateAvailable(true);
    });

    // Silently check ETag (304 / 0 bytes when unchanged) on network recovery or returning to an idle tab.
    const onOnline = () => {
      void hydrateFromServer(false);
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const last = useAppStore.getState().lastSyncedAt;
      if (Date.now() - last > 30_000) {
        void hydrateFromServer(false);
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      detachTheme();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [hydrateFromServer, setAppUpdateAvailable]);

  // Silently heal missing server favicon caches (e.g. sites blocked from server) after server scrape settles.
  useEffect(() => {
    const canWrite = !authStatus.auth_required || authStatus.authenticated;
    if (!canWrite || bookmarks.length === 0) return;
    const timer = window.setTimeout(() => {
      void syncMissingFavicons(bookmarks, canWrite);
    }, 2500);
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

      {/* Bottom-Left Collapsible Planner Dock (Fades out in Zen Mode) */}
      <PlannerDock />

      {/* Bottom-Right Collapsible Pomodoro & Todo/Notes Dock */}
      <ProductivityDock />

      {/* On-demand Lazy-Loaded Glassmorphism Overlays & Slide-Over Drawer */}
      <Suspense fallback={null}>
        {openFolderId && <FolderModal />}
        {telemetryModalOpen && <TelemetryModal />}
        {settingsOpen && <SettingsDrawer />}
        {bookmarkModalOpen && <BookmarkWidgetModal />}
        {plannerModalOpen && <PlannerDetailModal />}
        {authModalOpen && <AuthModal />}
      </Suspense>
      {/* Subtle reload pill when Service Worker finishes downloading a newer frontend deployment */}
      {appUpdateAvailable && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 fg-animate-modal">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="fg-glass-pill flex items-center gap-2 px-3.5 py-2 rounded-full text-[12px] font-medium cursor-pointer transition-transform active:scale-95"
            style={{
              color: 'var(--fg-text-strong)',
              borderColor: 'var(--fg-primary-border)',
            }}
          >
            <RefreshCw className="w-3.5 h-3.5" style={{ color: 'var(--fg-primary)' }} />
            <span>已同步新版本，点击刷新生效</span>
          </button>
        </div>
      )}

      <Toast />
    </div>
  );
}

export default App;
