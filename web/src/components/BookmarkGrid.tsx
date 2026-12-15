import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { FolderPlus, MoreHorizontal, Plus } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { SiteIcon } from '@/components/SiteIcon';
import { BookmarkTitleLabel } from '@/components/BookmarkTitleLabel';
import { safeOpenUrl } from '@/lib/urlSafety';
import type { Bookmark, BookmarkReorderItem } from '@/types';

interface SortableTileProps {
  bookmark: Bookmark;
  childrenOfFolder: Bookmark[];
  shortcutNumber: number | null;
  mergeState: 'none' | 'into-folder' | 'create-folder';
  onOpen: (bm: Bookmark) => void;
  onEdit: (bm: Bookmark) => void;
}

function SortableTile({
  bookmark,
  childrenOfFolder,
  shortcutNumber,
  mergeState,
  onOpen,
  onEdit,
}: SortableTileProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: bookmark.id });

  const isMergeHighlighted = mergeState !== 'none';
  const [hovered, setHovered] = useState(false);

  const style = {
    transform: isMergeHighlighted ? undefined : CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      className="group relative flex flex-col items-center gap-2 select-none touch-none"
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => onOpen(bookmark)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpen(bookmark);
          }
        }}
        className="fg-glass-tile relative flex items-center justify-center cursor-pointer outline-none focus-visible:ring-2"
        style={
          isMergeHighlighted
            ? {
                borderColor: 'var(--fg-primary)',
                boxShadow: '0 0 0 2px var(--fg-border-focus), var(--fg-shadow-tile-hover)',
                transform: 'scale(1.06)',
              }
            : undefined
        }
        title={bookmark.type === 'folder' ? `${bookmark.title}（文件夹）` : `${bookmark.title}\n${bookmark.url}`}
      >
        {bookmark.type === 'folder' ? (
          <div className="w-full h-full p-2.5 grid grid-cols-2 gap-1.5 place-items-center">
            {childrenOfFolder.slice(0, 4).map((child) => (
              <SiteIcon
                key={child.id}
                title={child.title}
                url={child.url}
                iconType={child.icon_type}
                iconValue={child.icon_value}
                size="sm"
              />
            ))}
            {childrenOfFolder.length === 0 && (
              <FolderPlus className="col-span-2 w-5 h-5 opacity-55" style={{ color: 'var(--fg-text-muted)' }} />
            )}
          </div>
        ) : (
          <SiteIcon
            title={bookmark.title}
            url={bookmark.url}
            iconType={bookmark.icon_type}
            iconValue={bookmark.icon_value}
            size="md"
          />
        )}

        {/* Quick Edit Micro-Button on Hover */}
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onEdit(bookmark);
          }}
          className="opacity-0 group-hover:opacity-100 absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full flex items-center justify-center cursor-pointer transition-opacity"
          style={{
            backgroundColor: 'var(--fg-surface-high)',
            border: '1px solid var(--fg-border-hover)',
            color: 'var(--fg-text-primary)',
          }}
          title="编辑书签"
          aria-label={`编辑 ${bookmark.title}`}
        >
          <MoreHorizontal className="w-3 h-3" />
        </button>

        {/* Subtle Keyboard Shortcut Badge (1-9) on Hover */}
        {shortcutNumber !== null && !isMergeHighlighted && (
          <span
            className="opacity-0 group-hover:opacity-80 pointer-events-none absolute -top-1.5 -left-1.5 w-4 h-4 rounded-full fg-mono text-[10px] flex items-center justify-center transition-opacity"
            style={{
              backgroundColor: 'var(--fg-surface-high)',
              border: '1px solid var(--fg-border-subtle)',
              color: 'var(--fg-text-muted)',
            }}
          >
            {shortcutNumber}
          </span>
        )}

        {/* Merge / Drop into Folder Indicator Pill */}
        {isMergeHighlighted && (
          <span
            className="pointer-events-none absolute -bottom-2.5 whitespace-nowrap px-2 py-0.5 rounded-full text-[10px] font-medium z-10"
            style={{
              backgroundColor: 'var(--fg-primary)',
              color: 'var(--fg-on-primary)',
            }}
          >
            {mergeState === 'into-folder' ? '移入文件夹' : '合并为文件夹'}
          </span>
        )}
      </div>

      <BookmarkTitleLabel
        title={bookmark.title}
        active={hovered}
        disabled={isDragging || isMergeHighlighted}
        className="fg-site-label text-[13px] font-medium leading-[18px] text-center truncate"
        style={{ maxWidth: 'calc(var(--fg-icon-size, 64px) + 28px)' }}
      />
    </div>
  );
}

export function BookmarkGrid() {
  const bookmarks = useAppStore((s) => s.bookmarks);
  const zenMode = useAppStore((s) => s.zenMode);
  const setOpenFolderId = useAppStore((s) => s.setOpenFolderId);
  const openBookmarkModal = useAppStore((s) => s.openBookmarkModal);
  const createBookmark = useAppStore((s) => s.createBookmark);
  const reorderBookmarks = useAppStore((s) => s.reorderBookmarks);
  const showToast = useAppStore((s) => s.showToast);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState<string | null>(null);
  const [mergeKind, setMergeKind] = useState<'none' | 'into-folder' | 'create-folder'>('none');

  const hoverTimerRef = useRef<number | null>(null);
  const pendingHoverIdRef = useRef<string | null>(null);

  const rootBookmarks = useMemo(
    () =>
      bookmarks
        .filter((b) => !b.parent_id)
        .sort((a, b) => a.sort_order - b.sort_order || a.created_at - b.created_at),
    [bookmarks],
  );

  const childrenByFolder = useMemo(() => {
    const map = new Map<string, Bookmark[]>();
    for (const b of bookmarks) {
      if (b.parent_id) {
        const arr = map.get(b.parent_id) || [];
        arr.push(b);
        map.set(b.parent_id, arr);
      }
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => a.sort_order - b.sort_order || a.created_at - b.created_at);
    }
    return map;
  }, [bookmarks]);

  const activeBookmark = useMemo(
    () => rootBookmarks.find((b) => b.id === activeId) || null,
    [rootBookmarks, activeId],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

  // Prefer pointerWithin so hovering directly over a folder reliably targets the folder without dodging.
  const collisionDetection: CollisionDetection = (args) => {
    const pointerHits = pointerWithin(args);
    if (pointerHits.length > 0) {
      return pointerHits;
    }
    return closestCenter(args);
  };

  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    pendingHoverIdRef.current = null;
  };

  useEffect(() => () => clearHoverTimer(), []);

  const handleOpen = (bm: Bookmark) => {
    if (bm.type === 'folder') {
      setOpenFolderId(bm.id);
      return;
    }
    safeOpenUrl(bm.url, true);
  };

  const handleEdit = (bm: Bookmark) => {
    if (bm.type === 'folder') {
      setOpenFolderId(bm.id);
      return;
    }
    openBookmarkModal({ tab: 'bookmark', editingBookmark: bm, defaultParentId: bm.parent_id });
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
    setMergeTargetId(null);
    setMergeKind('none');
    clearHoverTimer();
  };

  const handleDragOver = (event: DragOverEvent) => {
    const activeItem = rootBookmarks.find((b) => b.id === String(event.active.id));
    const overId = event.over ? String(event.over.id) : null;
    const overItem = overId ? rootBookmarks.find((b) => b.id === overId) : null;

    if (!activeItem || !overItem || activeItem.id === overItem.id || activeItem.type === 'folder') {
      clearHoverTimer();
      setMergeTargetId(null);
      setMergeKind('none');
      return;
    }

    // Dropping a link directly onto a folder activates "move into folder" immediately
    // and locks the folder tile in place so it never shifts away under the pointer.
    if (overItem.type === 'folder') {
      clearHoverTimer();
      setMergeTargetId(overItem.id);
      setMergeKind('into-folder');
      return;
    }

    // Hovering a link over another link activates "merge into new folder" after a deliberate pause (420ms)
    // so fast drags still reorder smoothly without unintended merges.
    if (pendingHoverIdRef.current !== overItem.id) {
      clearHoverTimer();
      setMergeTargetId(null);
      setMergeKind('none');
      pendingHoverIdRef.current = overItem.id;

      hoverTimerRef.current = window.setTimeout(() => {
        setMergeTargetId(overItem.id);
        setMergeKind('create-folder');
      }, 420);
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const draggedId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : null;
    const confirmedMergeTarget = mergeTargetId;
    const confirmedMergeKind = mergeKind;

    clearHoverTimer();
    setActiveId(null);
    setMergeTargetId(null);
    setMergeKind('none');

    if (!overId || draggedId === overId) return;

    const dragged = rootBookmarks.find((b) => b.id === draggedId);
    const target = rootBookmarks.find((b) => b.id === overId);
    if (!dragged || !target) return;

    // Action A: Drop link into an existing folder
    if (confirmedMergeTarget === target.id && confirmedMergeKind === 'into-folder' && dragged.type === 'link' && target.type === 'folder') {
      const folderChildren = childrenByFolder.get(target.id) || [];
      const remainingRoot = rootBookmarks.filter((b) => b.id !== dragged.id);

      const updates: BookmarkReorderItem[] = [
        ...remainingRoot.map((b, idx) => ({ id: b.id, parent_id: null, sort_order: idx })),
        { id: dragged.id, parent_id: target.id, sort_order: folderChildren.length },
      ];
      const nextAll = bookmarks.map((b) => {
        const u = updates.find((item) => item.id === b.id);
        return u ? { ...b, parent_id: u.parent_id, sort_order: u.sort_order } : b;
      });
      await reorderBookmarks(nextAll, updates);
      showToast(`已将「${dragged.title}」移入「${target.title}」`, 'success');
      return;
    }

    // Action B: Merge two links into a brand-new folder
    if (confirmedMergeTarget === target.id && confirmedMergeKind === 'create-folder' && dragged.type === 'link' && target.type === 'link') {
      const targetIndex = rootBookmarks.findIndex((b) => b.id === target.id);
      const newFolder = await createBookmark({
        type: 'folder',
        title: '新建文件夹',
        parent_id: null,
        sort_order: targetIndex,
      });
      if (!newFolder) return;

      const latestAll = useAppStore.getState().bookmarks;
      const newRootOrder = rootBookmarks
        .filter((b) => b.id !== dragged.id)
        .map((b) => (b.id === target.id ? newFolder : b));

      const updates: BookmarkReorderItem[] = [
        ...newRootOrder.map((b, idx) => ({ id: b.id, parent_id: null, sort_order: idx })),
        { id: target.id, parent_id: newFolder.id, sort_order: 0 },
        { id: dragged.id, parent_id: newFolder.id, sort_order: 1 },
      ];
      const nextAll = latestAll.map((b) => {
        const u = updates.find((item) => item.id === b.id);
        return u ? { ...b, parent_id: u.parent_id, sort_order: u.sort_order } : b;
      });

      await reorderBookmarks(nextAll, updates);
      setOpenFolderId(newFolder.id);
      showToast('已合成新文件夹，可直接在顶部重命名', 'success');
      return;
    }

    // Action C: Standard grid reorder
    const oldIndex = rootBookmarks.findIndex((b) => b.id === draggedId);
    const newIndex = rootBookmarks.findIndex((b) => b.id === overId);
    if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;

    const reordered = arrayMove(rootBookmarks, oldIndex, newIndex);
    const updates: BookmarkReorderItem[] = reordered.map((b, idx) => ({
      id: b.id,
      parent_id: null,
      sort_order: idx,
    }));
    const nextAll = bookmarks.map((b) => {
      const u = updates.find((item) => item.id === b.id);
      return u ? { ...b, sort_order: u.sort_order } : b;
    });
    await reorderBookmarks(nextAll, updates);
  };

  return (
    <section
      aria-label="快捷书签网格"
      className="w-full mx-auto px-2 sm:px-4 mt-8 transition-[opacity,transform] duration-240 flex justify-center"
      style={{
        maxWidth: 'min(var(--fg-grid-max-width, 94vw), 96vw)',
        opacity: zenMode ? 0 : 1,
        pointerEvents: zenMode ? 'none' : 'auto',
        transform: zenMode ? 'translateY(10px)' : undefined,
      }}
    >
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={(e) => void handleDragEnd(e)}
        onDragCancel={() => {
          clearHoverTimer();
          setActiveId(null);
          setMergeTargetId(null);
          setMergeKind('none');
        }}
      >
        <SortableContext items={rootBookmarks.map((b) => b.id)} strategy={rectSortingStrategy}>
          <div className="fg-bookmark-grid">
            {rootBookmarks.map((bm, index) => (
              <SortableTile
                key={bm.id}
                bookmark={bm}
                childrenOfFolder={childrenByFolder.get(bm.id) || []}
                shortcutNumber={index < 9 ? index + 1 : null}
                mergeState={mergeTargetId === bm.id ? mergeKind : 'none'}
                onOpen={handleOpen}
                onEdit={handleEdit}
              />
            ))}

            {/* Quiet Add Shortcut Tile */}
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => openBookmarkModal({ tab: 'bookmark', editingBookmark: null, defaultParentId: null })}
                className="fg-glass-tile flex items-center justify-center cursor-pointer opacity-70 hover:opacity-100"
                style={{
                  borderStyle: 'dashed',
                  color: 'var(--fg-text-secondary)',
                }}
                title="添加书签"
                aria-label="添加新书签"
              >
                <Plus className="w-5 h-5" />
              </button>
              <span className="fg-site-label text-[13px] opacity-75">添加</span>
            </div>
          </div>
        </SortableContext>

        {typeof document !== 'undefined'
          ? createPortal(
              <DragOverlay
                zIndex={60}
                dropAnimation={{ duration: 160, easing: 'cubic-bezier(0.2, 0, 0, 1)' }}
              >
                {activeBookmark ? (
                  <div className="flex flex-col items-center gap-2 pointer-events-none">
                    <div
                      className="fg-glass-tile flex items-center justify-center scale-105"
                      style={{
                        borderColor: 'var(--fg-primary)',
                        boxShadow: 'var(--fg-shadow-modal)',
                      }}
                    >
                      {activeBookmark.type === 'folder' ? (
                        <div className="w-full h-full p-2.5 grid grid-cols-2 gap-1.5 place-items-center">
                          {(childrenByFolder.get(activeBookmark.id) || []).slice(0, 4).map((child) => (
                            <SiteIcon
                              key={child.id}
                              title={child.title}
                              url={child.url}
                              iconType={child.icon_type}
                              iconValue={child.icon_value}
                              size="sm"
                            />
                          ))}
                        </div>
                      ) : (
                        <SiteIcon
                          title={activeBookmark.title}
                          url={activeBookmark.url}
                          iconType={activeBookmark.icon_type}
                          iconValue={activeBookmark.icon_value}
                          size="md"
                        />
                      )}
                    </div>
                    <span className="fg-site-label text-[13px] font-medium">{activeBookmark.title}</span>
                  </div>
                ) : null}
              </DragOverlay>,
              document.body,
            )
          : null}
      </DndContext>
    </section>
  );
}
