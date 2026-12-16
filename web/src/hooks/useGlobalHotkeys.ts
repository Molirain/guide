import { type RefObject, useEffect } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { safeOpenUrl } from '@/lib/urlSafety';

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

/**
 * Global keyboard shortcuts:
 * - `/` : Focus search input
 * - `1`–`9` : Open N-th root bookmark (or open folder modal)
 * - `z` : Toggle Zen / Focus Mode
 * - `Esc` : Close topmost modal/drawer or blur search input
 * Disabled automatically when typing inside input / textarea / contenteditable.
 */
export function useGlobalHotkeys(searchInputRef: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const store = useAppStore.getState();

      // Escape always works to close topmost overlay or blur search input
      if (e.key === 'Escape') {
        if (store.closeTopOverlay()) {
          e.preventDefault();
          return;
        }
        if (document.activeElement === searchInputRef.current) {
          searchInputRef.current?.blur();
          e.preventDefault();
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableElement(e.target)) return;

      const hasOverlayOpen =
        store.authModalOpen ||
        store.plannerModal.open ||
        store.bookmarkModal.open ||
        store.telemetryModalOpen ||
        Boolean(store.openFolderId) ||
        store.settingsOpen;

      if (hasOverlayOpen) return;

      if (e.key === '/') {
        e.preventDefault();
        e.stopPropagation();
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
        return;
      }

      if (e.key === 'z' || e.key === 'Z') {
        e.preventDefault();
        store.toggleZenMode();
        return;
      }

      if (e.key >= '1' && e.key <= '9') {
        const idx = Number(e.key) - 1;
        const rootBookmarks = store.bookmarks
          .filter((b) => !b.parent_id)
          .sort((a, b) => a.sort_order - b.sort_order || a.created_at - b.created_at);
        const item = rootBookmarks[idx];
        if (!item) return;

        e.preventDefault();
        if (item.type === 'folder') {
          store.setOpenFolderId(item.id);
        } else if (item.url) {
          safeOpenUrl(item.url, true);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchInputRef]);
}
