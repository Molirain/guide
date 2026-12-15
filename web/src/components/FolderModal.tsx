import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { FolderOutput, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { SiteIcon } from '@/components/SiteIcon';
import { BookmarkTitleLabel } from '@/components/BookmarkTitleLabel';
import { safeOpenUrl } from '@/lib/urlSafety';
import type { Bookmark, BookmarkReorderItem } from '@/types';

interface FolderChildTileProps {
  item: Bookmark;
  onEdit: (bm: Bookmark) => void;
  onMoveOut: (bm: Bookmark) => void;
}

function FolderChildTile({ item, onEdit, onMoveOut }: FolderChildTileProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
  });
  const [hovered, setHovered] = useState(false);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.45 : 1,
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
      className="group relative flex flex-col items-center gap-2 p-1.5 select-none touch-none"
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => safeOpenUrl(item.url, true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            safeOpenUrl(item.url, true);
          }
        }}
        className="fg-glass-nested relative w-20 h-20 rounded-2xl flex items-center justify-center cursor-pointer hover:scale-[1.03] transition-transform"
        title={`${item.title}\n${item.url}`}
      >
        <SiteIcon
          title={item.title}
          url={item.url}
          iconType={item.icon_type}
          iconValue={item.icon_value}
          size="lg"
        />

        {/* Hover Actions: Move Out + Edit */}
        <div className="opacity-0 group-hover:opacity-100 absolute top-1.5 right-1.5 flex items-center gap-1 transition-opacity">
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onMoveOut(item);
            }}
            className="w-5 h-5 rounded-full flex items-center justify-center cursor-pointer"
            style={{
              backgroundColor: 'var(--fg-surface-highest)',
              border: '1px solid var(--fg-border-hover)',
              color: 'var(--fg-text-secondary)',
            }}
            title="移出到桌面"
            aria-label={`移出 ${item.title}`}
          >
            <FolderOutput className="w-3 h-3" />
          </button>
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onEdit(item);
            }}
            className="w-5 h-5 rounded-full flex items-center justify-center cursor-pointer"
            style={{
              backgroundColor: 'var(--fg-surface-highest)',
              border: '1px solid var(--fg-border-hover)',
              color: 'var(--fg-text-secondary)',
            }}
            title="编辑书签"
            aria-label={`编辑 ${item.title}`}
          >
            <Pencil className="w-2.5 h-2.5" />
          </button>
        </div>
      </div>

      <BookmarkTitleLabel
        title={item.title}
        active={hovered}
        disabled={isDragging}
        className="text-[13px] font-medium text-center max-w-[96px] truncate"
        style={{ color: 'var(--fg-text-primary)' }}
      />
    </div>
  );
}

export function FolderModal() {
  const openFolderId = useAppStore((s) => s.openFolderId);
  const setOpenFolderId = useAppStore((s) => s.setOpenFolderId);
  const bookmarks = useAppStore((s) => s.bookmarks);
  const updateBookmark = useAppStore((s) => s.updateBookmark);
  const deleteBookmark = useAppStore((s) => s.deleteBookmark);
  const reorderBookmarks = useAppStore((s) => s.reorderBookmarks);
  const openBookmarkModal = useAppStore((s) => s.openBookmarkModal);
  const showToast = useAppStore((s) => s.showToast);

  const folder = useMemo(
    () => bookmarks.find((b) => b.id === openFolderId && b.type === 'folder') || null,
    [bookmarks, openFolderId],
  );

  const children = useMemo(
    () =>
      bookmarks
        .filter((b) => b.parent_id === openFolderId)
        .sort((a, b) => a.sort_order - b.sort_order || a.created_at - b.created_at),
    [bookmarks, openFolderId],
  );

  const [titleDraft, setTitleDraft] = useState('');
  const modalBoxRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (folder) {
      setTitleDraft(folder.title);
    }
  }, [folder]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

  if (!folder) return null;

  const commitTitle = async () => {
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setTitleDraft(folder.title);
      return;
    }
    if (trimmed !== folder.title) {
      await updateBookmark(folder.id, {
        ...folder,
        title: trimmed,
      });
    }
  };

  const handleMoveOut = async (item: Bookmark) => {
    const rootItems = bookmarks.filter((b) => !b.parent_id);
    const remainingChildren = children.filter((c) => c.id !== item.id);
    const updates: BookmarkReorderItem[] = [
      { id: item.id, parent_id: null, sort_order: rootItems.length },
      ...remainingChildren.map((c, idx) => ({ id: c.id, parent_id: folder.id, sort_order: idx })),
    ];
    const nextAll = bookmarks.map((b) => {
      const u = updates.find((x) => x.id === b.id);
      return u ? { ...b, parent_id: u.parent_id, sort_order: u.sort_order } : b;
    });
    await reorderBookmarks(nextAll, updates);
    showToast(`已将「${item.title}」移出到桌面`, 'info');
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const draggedId = String(event.active.id);
    const dragged = children.find((c) => c.id === draggedId);
    if (!dragged) return;

    // Check if dragged completely outside the modal box -> move out to root!
    const rect = modalBoxRef.current?.getBoundingClientRect();
    const activeRect = event.active.rect.current.translated;
    if (rect && activeRect) {
      const cx = activeRect.left + activeRect.width / 2;
      const cy = activeRect.top + activeRect.height / 2;
      const outside = cx < rect.left || cx > rect.right || cy < rect.top || cy > rect.bottom;
      if (outside) {
        await handleMoveOut(dragged);
        return;
      }
    }

    const overId = event.over ? String(event.over.id) : null;
    if (!overId || draggedId === overId) return;

    const oldIdx = children.findIndex((c) => c.id === draggedId);
    const newIdx = children.findIndex((c) => c.id === overId);
    if (oldIdx < 0 || newIdx < 0 || oldIdx === newIdx) return;

    const reordered = arrayMove(children, oldIdx, newIdx);
    const updates: BookmarkReorderItem[] = reordered.map((c, idx) => ({
      id: c.id,
      parent_id: folder.id,
      sort_order: idx,
    }));
    const nextAll = bookmarks.map((b) => {
      const u = updates.find((x) => x.id === b.id);
      return u ? { ...b, sort_order: u.sort_order } : b;
    });
    await reorderBookmarks(nextAll, updates);
  };

  const handleDissolveFolder = async () => {
    await deleteBookmark(folder.id, false);
    showToast(`已解散文件夹「${folder.title}」，内部书签已放回桌面`, 'info');
  };

  return (
    <div
      className="fg-scrim fg-animate-fade fixed inset-0 z-40 flex items-center justify-center p-4 sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          setOpenFolderId(null);
        }
      }}
    >
      <div
        ref={modalBoxRef}
        role="dialog"
        aria-modal="true"
        aria-label={`文件夹：${folder.title}`}
        className="fg-glass-modal fg-animate-modal w-full max-w-[640px] rounded-3xl overflow-hidden flex flex-col"
      >
        {/* Modal Header: Inline-Editable Folder Title + Pill Count + Actions */}
        <div className="flex items-center justify-between gap-3 px-7 pt-6 pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="flex items-center gap-2 pb-1 transition-colors"
              style={{ borderBottom: '1px solid var(--fg-border-focus)' }}
            >
              <input
                ref={titleInputRef}
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => void commitTitle()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                aria-label="文件夹名称"
                className="bg-transparent border-0 outline-none text-[22px] font-medium tracking-tight w-40 sm:w-52"
                style={{ color: 'var(--fg-text-strong)' }}
              />
              <button
                type="button"
                onClick={() => titleInputRef.current?.focus()}
                className="cursor-pointer opacity-70 hover:opacity-100 transition-opacity"
                style={{ color: 'var(--fg-text-secondary)' }}
                title="重命名文件夹"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            </div>
            <span
              className="fg-mono px-2.5 py-0.5 rounded-full text-[11px] shrink-0"
              style={{
                backgroundColor: 'var(--fg-glass-nested-bg)',
                border: '1px solid var(--fg-border-subtle)',
                color: 'var(--fg-text-secondary)',
              }}
            >
              {children.length} 项
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                openBookmarkModal({
                  tab: 'bookmark',
                  editingBookmark: null,
                  defaultParentId: folder.id,
                })
              }
              className="fg-glass-nested px-3 py-1.5 rounded-full text-[13px] font-medium flex items-center gap-1 cursor-pointer hover:opacity-95 active:scale-95"
              style={{ color: 'var(--fg-text-primary)' }}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>添加</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDissolveFolder()}
              className="fg-glass-nested w-8 h-8 rounded-full flex items-center justify-center cursor-pointer active:scale-95"
              style={{ color: 'var(--fg-error)' }}
              title="解散文件夹（保留书签到桌面）"
              aria-label="解散文件夹"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setOpenFolderId(null)}
              className="fg-glass-nested w-8 h-8 rounded-full flex items-center justify-center cursor-pointer active:scale-95"
              style={{ color: 'var(--fg-text-secondary)' }}
              aria-label="关闭文件夹弹窗"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-Bookmark 4-Column Symmetrical Grid */}
        <div className="px-7 py-4 max-h-[58vh] overflow-y-auto fg-scroll">
          {children.length === 0 ? (
            <div className="py-10 text-center text-[13px]" style={{ color: 'var(--fg-text-muted)' }}>
              文件夹为空，点击右上角「+ 添加」或将桌面书签拖入此文件夹。
            </div>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={(e) => void handleDragEnd(e)}
            >
              <SortableContext items={children.map((c) => c.id)} strategy={rectSortingStrategy}>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-4">
                  {children.map((item) => (
                    <FolderChildTile
                      key={item.id}
                      item={item}
                      onEdit={(bm) =>
                        openBookmarkModal({
                          tab: 'bookmark',
                          editingBookmark: bm,
                          defaultParentId: folder.id,
                        })
                      }
                      onMoveOut={(bm) => void handleMoveOut(bm)}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          )}
        </div>

        {/* Subtle Modal Footer */}
        <div
          className="flex items-center justify-between px-7 py-3.5 text-[12px]"
          style={{
            borderTop: '1px solid var(--fg-divider)',
            color: 'var(--fg-text-muted)',
          }}
        >
          <span>拖拽图标可调整顺序，拖出弹窗或点击右上角按钮移出文件夹</span>
          <span
            className="fg-mono text-[11px] px-2 py-0.5 rounded shrink-0"
            style={{
              backgroundColor: 'var(--fg-glass-nested-bg)',
              border: '1px solid var(--fg-border-subtle)',
            }}
          >
            Esc 关闭
          </span>
        </div>
      </div>
    </div>
  );
}
