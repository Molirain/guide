import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Pencil, Pin, Trash2, Upload, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { SiteIcon } from '@/components/SiteIcon';
import { daysUntilDate } from '@/lib/format';
import { ApiError, api } from '@/lib/api';
import {
  bumpFaviconCacheVersion,
  clearOriginDirect,
  clearResolvedIcon,
  markOriginDirect,
  syncSingleFavicon,
} from '@/lib/faviconSync';
import type { Countdown } from '@/types';

export function BookmarkWidgetModal() {
  const modal = useAppStore((s) => s.bookmarkModal);
  const closeModal = useAppStore((s) => s.closeBookmarkModal);
  const bookmarks = useAppStore((s) => s.bookmarks);
  const createBookmark = useAppStore((s) => s.createBookmark);
  const updateBookmark = useAppStore((s) => s.updateBookmark);
  const deleteBookmark = useAppStore((s) => s.deleteBookmark);
  const countdowns = useAppStore((s) => s.countdowns);
  const createCountdown = useAppStore((s) => s.createCountdown);
  const updateCountdown = useAppStore((s) => s.updateCountdown);
  const deleteCountdown = useAppStore((s) => s.deleteCountdown);
  const showToast = useAppStore((s) => s.showToast);

  const folders = useMemo(
    () => bookmarks.filter((b) => b.type === 'folder'),
    [bookmarks],
  );

  // Bookmark form state
  const [url, setUrl] = useState('');
  const [debouncedPreviewUrl, setDebouncedPreviewUrl] = useState('');
  const [title, setTitle] = useState('');
  const [iconType, setIconType] = useState<'auto' | 'direct' | 'url' | 'upload'>('auto');
  const [iconValue, setIconValue] = useState('');
  const [parentId, setParentId] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  // Countdown form state
  const [editingCountdown, setEditingCountdown] = useState<Countdown | null>(null);
  const [cdTitle, setCdTitle] = useState('');
  const [cdDate, setCdDate] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() + 3);
    return d.toISOString().slice(0, 10);
  });
  const [cdPinned, setCdPinned] = useState(true);

  const iconFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!modal.open) return;
    const bm = modal.editingBookmark;
    if (bm) {
      setUrl(bm.url);
      setDebouncedPreviewUrl(bm.url);
      setTitle(bm.title);
      setIconType(
        bm.icon_type === 'direct' || bm.icon_type === 'url' || bm.icon_type === 'upload'
          ? bm.icon_type
          : 'auto',
      );
      setIconValue(bm.icon_value || '');
      setParentId(bm.parent_id);
    } else {
      setUrl('');
      setDebouncedPreviewUrl('');
      setTitle('');
      setIconType('auto');
      setIconValue('');
      setParentId(modal.defaultParentId ?? null);
    }
    setCreatingFolder(false);
    setNewFolderName('');
    setEditingCountdown(null);
    setCdTitle('');
  }, [modal.open, modal.editingBookmark, modal.defaultParentId]);

  const normalizedUrl = (() => {
    const t = url.trim();
    if (!t) return '';
    return /^https?:\/\//i.test(t) ? t : `https://${t}`;
  })();

  // Debounce live preview URL while typing so partial keystrokes never fire bogus favicon requests.
  useEffect(() => {
    if (!modal.open) return;
    if (!normalizedUrl) {
      setDebouncedPreviewUrl('');
      return;
    }
    if (normalizedUrl === debouncedPreviewUrl) return;
    const timer = window.setTimeout(() => {
      setDebouncedPreviewUrl(normalizedUrl);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [modal.open, normalizedUrl, debouncedPreviewUrl]);

  if (!modal.open) return null;

  const handleAutoFillFromUrl = async () => {
    if (!normalizedUrl) return;
    try {
      const host = new URL(normalizedUrl).hostname.replace(/^www\./, '');
      if (!title.trim()) {
        const pretty = host.split('.')[0];
        setTitle(pretty.charAt(0).toUpperCase() + pretty.slice(1));
      }
      setDebouncedPreviewUrl(normalizedUrl);
      if (iconType !== 'direct') {
        setIconType('auto');
      }

      clearResolvedIcon(normalizedUrl);

      if (iconType === 'direct') {
        markOriginDirect(normalizedUrl);
        bumpFaviconCacheVersion(normalizedUrl);
        showToast('已刷新浏览器直连图标预览', 'info');
        return;
      }

      // Step 1: Clear any direct-only hint, purge stale server cache, and let backend scrape HTML <link rel="icon">.
      clearOriginDirect(normalizedUrl);
      let serverCached = false;
      let unauthorized = false;
      try {
        const res = await api.refreshFavicon(normalizedUrl);
        serverCached = Boolean(res?.cached);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          unauthorized = true;
        }
        serverCached = false;
      }

      // Always bump cache version so <SiteIcon /> + SW overwrite/evict canonical cache immediately.
      bumpFaviconCacheVersion(normalizedUrl);

      if (serverCached) {
        showToast('已从目标网站重新拉取并缓存图标（每周自动更新）', 'success');
        return;
      }

      if (unauthorized) {
        showToast('当前为只读模式，已刷新本地预览；如需写入服务端缓存请先解锁管理员', 'info');
        return;
      }

      // Step 2: Server cannot reach this site (e.g. blocked or mTLS) -> try visitor's browser network.
      const synced = await syncSingleFavicon(normalizedUrl, true);
      if (synced) {
        showToast('已通过当前浏览器网络拉取并缓存图标到服务端', 'info');
      } else {
        markOriginDirect(normalizedUrl);
        bumpFaviconCacheVersion(normalizedUrl);
        showToast('已切换为浏览器直连加载（mTLS / 内网推荐）', 'info');
      }
    } catch {
      showToast('请输入合法的网址', 'error');
    }
  };

  const handleUploadCustomIcon = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 256 * 1024) {
      showToast('书签图标文件请控制在 256 KB 以内', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setIconType('upload');
        setIconValue(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleQuickCreateFolder = async () => {
    const name = newFolderName.trim();
    if (!name) return;
    const folder = await createBookmark({ type: 'folder', title: name, parent_id: null });
    if (folder) {
      setParentId(folder.id);
      setCreatingFolder(false);
      setNewFolderName('');
      showToast(`已新建分组「${folder.title}」`, 'success');
    }
  };

  const handleSaveBookmark = async () => {
    const cleanUrl = normalizedUrl;
    const cleanTitle = title.trim();
    if (!cleanUrl) {
      showToast('请输入网站地址 (URL)', 'error');
      return;
    }
    if (!cleanTitle) {
      showToast('请输入网站名称', 'error');
      return;
    }

    const payload = {
      type: 'link' as const,
      title: cleanTitle,
      url: cleanUrl,
      icon_type: iconType,
      icon_value: iconType === 'auto' || iconType === 'direct' ? '' : iconValue.trim(),
      parent_id: parentId,
    };

    const res = modal.editingBookmark
      ? await updateBookmark(modal.editingBookmark.id, { ...modal.editingBookmark, ...payload })
      : await createBookmark(payload);

    if (res) {
      if (iconType === 'auto') {
        void syncSingleFavicon(cleanUrl, false);
      }
      showToast(modal.editingBookmark ? '书签已更新' : '书签已添加', 'success');
      closeModal();
    }
  };

  const handleDeleteBookmark = async () => {
    if (!modal.editingBookmark) return;
    const ok = await deleteBookmark(modal.editingBookmark.id, false);
    if (ok) {
      showToast('书签已删除', 'info');
      closeModal();
    }
  };

  const handleSaveCountdown = async () => {
    const cleanTitle = cdTitle.trim();
    if (!cleanTitle || !cdDate) {
      showToast('请填写倒计时事件名称与目标日期', 'error');
      return;
    }
    const res = editingCountdown
      ? await updateCountdown(editingCountdown.id, {
          title: cleanTitle,
          target_date: cdDate,
          pinned: cdPinned,
        })
      : await createCountdown({
          title: cleanTitle,
          target_date: cdDate,
          pinned: cdPinned,
        });

    if (res) {
      showToast(editingCountdown ? '倒计时已更新' : '倒计时已保存', 'success');
      setEditingCountdown(null);
      setCdTitle('');
    }
  };

  const previewDays = cdDate ? daysUntilDate(cdDate) : 0;

  return (
    <div
      className="fg-scrim fg-animate-fade fixed inset-0 z-40 flex items-center justify-center p-4 sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeModal();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="书签与小组件管理"
        className="fg-glass-modal fg-animate-modal w-full max-w-[880px] max-h-[88vh] rounded-3xl overflow-hidden flex flex-col"
      >
        {/* Header Bar */}
        <div
          className="flex items-center justify-between px-7 py-5 shrink-0"
          style={{ borderBottom: '1px solid var(--fg-divider)' }}
        >
          <div>
            <h2 className="text-[20px] font-medium tracking-tight" style={{ color: 'var(--fg-text-strong)' }}>
              书签与小组件管理
            </h2>
            <p className="text-[12px] mt-0.5" style={{ color: 'var(--fg-text-secondary)' }}>
              配置快捷书签入口、自定义图标与顶部置顶倒计时徽章
            </p>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="fg-glass-nested w-9 h-9 rounded-full flex items-center justify-center cursor-pointer active:scale-95"
            style={{ color: 'var(--fg-text-secondary)' }}
            aria-label="关闭弹窗"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Two-Column Workspace */}
        <div className="flex flex-col md:flex-row overflow-y-auto fg-scroll flex-1">
          {/* Left Column (~55%): Bookmark Editor */}
          <section
            className="w-full md:w-[55%] p-6 sm:p-7 flex flex-col justify-between gap-5"
            style={{ borderRight: '1px solid var(--fg-divider)' }}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[16px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
                  {modal.editingBookmark ? '编辑书签' : '添加书签'}
                </h3>
                <span
                  className="px-2.5 py-0.5 rounded-full text-[11px]"
                  style={{
                    backgroundColor: 'var(--fg-primary-tint)',
                    color: 'var(--fg-primary)',
                  }}
                >
                  实时预览
                </span>
              </div>

              {/* URL */}
              <div className="space-y-1.5">
                <label className="block text-[12px] font-medium" style={{ color: 'var(--fg-text-secondary)' }}>
                  网址 (URL)
                </label>
                <div className="relative flex items-center">
                  <input
                    type="text"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://github.com"
                    className="w-full h-10 pl-3.5 pr-22 rounded-lg text-[13px] outline-none"
                    style={{
                      backgroundColor: 'var(--fg-glass-nested-bg)',
                      border: '1px solid var(--fg-border-subtle)',
                      color: 'var(--fg-text-strong)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => void handleAutoFillFromUrl()}
                    className="absolute right-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer"
                    style={{
                      backgroundColor: 'var(--fg-primary-tint)',
                      color: 'var(--fg-primary)',
                    }}
                  >
                    自动拉取
                  </button>
                </div>
              </div>

              {/* Name */}
              <div className="space-y-1.5">
                <label className="block text-[12px] font-medium" style={{ color: 'var(--fg-text-secondary)' }}>
                  名称
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="例如：GitHub"
                  className="w-full h-10 px-3.5 rounded-lg text-[13px] outline-none"
                  style={{
                    backgroundColor: 'var(--fg-glass-nested-bg)',
                    border: '1px solid var(--fg-border-subtle)',
                    color: 'var(--fg-text-strong)',
                  }}
                />
              </div>

              {/* Icon Preview & Custom Controls */}
              <div className="space-y-1.5">
                <label className="block text-[12px] font-medium" style={{ color: 'var(--fg-text-secondary)' }}>
                  图标配置
                </label>
                <div className="fg-glass-nested rounded-xl p-3.5 flex items-start gap-4">
                  {/* Live Tile Preview */}
                  <div className="flex flex-col items-center shrink-0 w-20">
                    <div
                      className="w-14 h-14 rounded-2xl flex items-center justify-center"
                      style={{
                        backgroundColor: 'var(--fg-glass-base-bg)',
                        border: '1px solid var(--fg-border-hover)',
                      }}
                    >
                      <SiteIcon
                        title={title || '网站'}
                        url={debouncedPreviewUrl}
                        iconType={iconType}
                        iconValue={iconValue}
                        size="lg"
                      />
                    </div>
                    <span className="text-[12px] mt-1.5 max-w-full truncate" style={{ color: 'var(--fg-text-primary)' }}>
                      {title || '预览'}
                    </span>
                  </div>

                  {/* Segmented Icon Source */}
                  <div className="flex-1 space-y-2 min-w-0">
                    <div
                      className="grid grid-cols-4 p-0.5 rounded-lg text-[11px]"
                      style={{
                        backgroundColor: 'var(--fg-glass-base-bg)',
                        border: '1px solid var(--fg-border-subtle)',
                      }}
                    >
                      {(
                        [
                          ['auto', '自动获取'],
                          ['direct', '浏览器直连'],
                          ['url', '图标 URL'],
                          ['upload', '上传图片'],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setIconType(mode)}
                          className="py-1 rounded-md font-medium cursor-pointer transition-colors"
                          style={
                            iconType === mode
                              ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
                              : { color: 'var(--fg-text-secondary)' }
                          }
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {iconType === 'url' && (
                      <input
                        type="text"
                        value={iconValue}
                        onChange={(e) => setIconValue(e.target.value)}
                        placeholder="https://example.com/icon.svg"
                        className="w-full h-8 px-2.5 rounded-lg text-[12px] fg-mono outline-none"
                        style={{
                          backgroundColor: 'var(--fg-glass-base-bg)',
                          border: '1px solid var(--fg-border-subtle)',
                          color: 'var(--fg-text-primary)',
                        }}
                      />
                    )}

                    {iconType === 'upload' && (
                      <>
                        <input
                          ref={iconFileRef}
                          type="file"
                          accept="image/svg+xml,image/png,image/jpeg,image/webp,image/x-icon"
                          onChange={handleUploadCustomIcon}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => iconFileRef.current?.click()}
                          className="w-full h-8 px-3 rounded-lg text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                          style={{
                            backgroundColor: 'var(--fg-glass-base-bg)',
                            border: '1px solid var(--fg-border-subtle)',
                            color: 'var(--fg-text-primary)',
                          }}
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>{iconValue ? '重新选择图标 (SVG / PNG)' : '上传本地图标 · SVG / PNG'}</span>
                        </button>
                      </>
                    )}

                    {iconType === 'auto' && (
                      <p className="text-[11px] leading-relaxed m-0" style={{ color: 'var(--fg-text-muted)' }}>
                        公开站点由服务端抓取并每周自动静默更新；境外/mTLS 站点自动切换浏览器网络加载。
                      </p>
                    )}

                    {iconType === 'direct' && (
                      <p className="text-[11px] leading-relaxed m-0" style={{ color: 'var(--fg-text-muted)' }}>
                        绕过服务端代理，直接由当前浏览器加载目标站点图标（自动携带 mTLS 客户端证书，适合自建/内网服务）。
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Folder / Group Selection */}
              <div className="space-y-2">
                <label className="block text-[12px] font-medium" style={{ color: 'var(--fg-text-secondary)' }}>
                  所属分组
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setParentId(null)}
                    className="px-2.5 py-1 rounded-full text-[11px] cursor-pointer transition-colors"
                    style={
                      parentId === null
                        ? {
                            backgroundColor: 'var(--fg-primary-tint)',
                            border: '1px solid var(--fg-border-focus)',
                            color: 'var(--fg-primary)',
                          }
                        : {
                            backgroundColor: 'var(--fg-glass-nested-bg)',
                            border: '1px solid var(--fg-border-subtle)',
                            color: 'var(--fg-text-secondary)',
                          }
                    }
                  >
                    桌面根目录
                  </button>
                  {folders.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setParentId(f.id)}
                      className="px-2.5 py-1 rounded-full text-[11px] cursor-pointer transition-colors"
                      style={
                        parentId === f.id
                          ? {
                              backgroundColor: 'var(--fg-primary-tint)',
                              border: '1px solid var(--fg-border-focus)',
                              color: 'var(--fg-primary)',
                            }
                          : {
                              backgroundColor: 'var(--fg-glass-nested-bg)',
                              border: '1px solid var(--fg-border-subtle)',
                              color: 'var(--fg-text-secondary)',
                            }
                      }
                    >
                      {f.title}
                    </button>
                  ))}
                  {!creatingFolder ? (
                    <button
                      type="button"
                      onClick={() => setCreatingFolder(true)}
                      className="px-2.5 py-1 rounded-full text-[11px] cursor-pointer"
                      style={{
                        border: '1px dashed var(--fg-border-hover)',
                        color: 'var(--fg-text-secondary)',
                      }}
                    >
                      + 新建分组
                    </button>
                  ) : (
                    <div className="inline-flex items-center gap-1">
                      <input
                        type="text"
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleQuickCreateFolder();
                        }}
                        placeholder="分组名"
                        className="w-24 px-2 py-0.5 rounded-full text-[11px] outline-none"
                        style={{
                          backgroundColor: 'var(--fg-glass-nested-bg)',
                          border: '1px solid var(--fg-border-focus)',
                          color: 'var(--fg-text-strong)',
                        }}
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => void handleQuickCreateFolder()}
                        className="px-2 py-0.5 rounded-full text-[11px] cursor-pointer"
                        style={{ backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }}
                      >
                        确定
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Bookmark Action Footer */}
            <div
              className="flex items-center justify-between pt-4"
              style={{ borderTop: '1px solid var(--fg-divider)' }}
            >
              {modal.editingBookmark ? (
                <button
                  type="button"
                  onClick={() => void handleDeleteBookmark()}
                  className="px-3 py-1.5 rounded-lg text-[13px] cursor-pointer hover:bg-white/5"
                  style={{ color: 'var(--fg-error)' }}
                >
                  删除书签
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="fg-glass-nested px-4 py-2 rounded-lg text-[13px] cursor-pointer"
                  style={{ color: 'var(--fg-text-secondary)' }}
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveBookmark()}
                  className="px-4 py-2 rounded-lg text-[13px] font-medium cursor-pointer active:scale-[0.98]"
                  style={{
                    backgroundColor: 'var(--fg-primary-tint)',
                    border: '1px solid var(--fg-border-focus)',
                    color: 'var(--fg-text-strong)',
                  }}
                >
                  保存书签
                </button>
              </div>
            </div>
          </section>

          {/* Right Column (~45%): Countdown Management */}
          <section className="w-full md:w-[45%] p-6 sm:p-7 flex flex-col justify-between gap-5">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[16px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
                  倒计时管理
                </h3>
                <span
                  className="px-2.5 py-0.5 rounded-full text-[11px]"
                  style={{
                    backgroundColor: 'var(--fg-glass-nested-bg)',
                    color: 'var(--fg-text-secondary)',
                  }}
                >
                  支持状态栏置顶
                </span>
              </div>

              {/* Saved Countdowns List */}
              <div className="space-y-2 max-h-44 overflow-y-auto fg-scroll pr-0.5">
                {countdowns.length === 0 && (
                  <div className="py-5 text-center text-[12px]" style={{ color: 'var(--fg-text-muted)' }}>
                    暂无倒计时，可在下方添加考试日或目标节点
                  </div>
                )}
                {countdowns.map((cd) => {
                  const days = daysUntilDate(cd.target_date);
                  return (
                    <div
                      key={cd.id}
                      className="fg-glass-nested rounded-xl p-3 flex items-center justify-between gap-2.5"
                      style={cd.pinned ? { borderColor: 'var(--fg-border-focus)' } : undefined}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {cd.pinned && (
                            <span
                              className="px-1.5 py-0.5 rounded text-[10px] shrink-0"
                              style={{ backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }}
                            >
                              已置顶
                            </span>
                          )}
                          <span className="text-[13px] font-medium truncate" style={{ color: 'var(--fg-text-strong)' }}>
                            {cd.title}
                          </span>
                        </div>
                        <div className="fg-mono text-[11px] mt-0.5" style={{ color: 'var(--fg-text-muted)' }}>
                          {cd.target_date}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className="fg-mono text-[16px] font-medium"
                          style={{ color: cd.pinned ? 'var(--fg-primary)' : 'var(--fg-text-primary)' }}
                        >
                          {Math.abs(days)}
                          <span className="font-sans text-[11px] ml-0.5" style={{ color: 'var(--fg-text-muted)' }}>
                            天
                          </span>
                        </span>
                        <div className="flex items-center gap-0.5">
                          {!cd.pinned && (
                            <button
                              type="button"
                              onClick={() => void updateCountdown(cd.id, { pinned: true })}
                              className="p-1 rounded cursor-pointer hover:bg-white/10"
                              style={{ color: 'var(--fg-text-secondary)' }}
                              title="置顶显示"
                            >
                              <Pin className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCountdown(cd);
                              setCdTitle(cd.title);
                              setCdDate(cd.target_date);
                              setCdPinned(cd.pinned);
                            }}
                            className="p-1 rounded cursor-pointer hover:bg-white/10"
                            style={{ color: 'var(--fg-text-secondary)' }}
                            title="编辑"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteCountdown(cd.id)}
                            className="p-1 rounded cursor-pointer hover:bg-white/10"
                            style={{ color: 'var(--fg-error)' }}
                            title="删除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add / Edit Countdown Form */}
              <div className="pt-4 space-y-3" style={{ borderTop: '1px solid var(--fg-divider)' }}>
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-medium" style={{ color: 'var(--fg-text-secondary)' }}>
                    {editingCountdown ? '编辑倒计时' : '新增倒计时'}
                  </span>
                  {editingCountdown && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCountdown(null);
                        setCdTitle('');
                      }}
                      className="text-[11px] cursor-pointer"
                      style={{ color: 'var(--fg-primary)' }}
                    >
                      取消编辑
                    </button>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[12px]" style={{ color: 'var(--fg-text-secondary)' }}>
                    事件名称
                  </label>
                  <input
                    type="text"
                    value={cdTitle}
                    onChange={(e) => setCdTitle(e.target.value)}
                    placeholder="例如：考研初试 / 毕业答辩"
                    className="w-full h-10 px-3.5 rounded-lg text-[13px] outline-none"
                    style={{
                      backgroundColor: 'var(--fg-glass-nested-bg)',
                      border: '1px solid var(--fg-border-subtle)',
                      color: 'var(--fg-text-strong)',
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[12px]" style={{ color: 'var(--fg-text-secondary)' }}>
                    目标日期
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1 flex items-center">
                      <Calendar
                        className="w-4 h-4 absolute left-3 pointer-events-none"
                        style={{ color: 'var(--fg-text-muted)' }}
                      />
                      <input
                        type="date"
                        value={cdDate}
                        onChange={(e) => setCdDate(e.target.value)}
                        className="w-full h-10 pl-9 pr-3 rounded-lg fg-mono text-[13px] outline-none"
                        style={{
                          backgroundColor: 'var(--fg-glass-nested-bg)',
                          border: '1px solid var(--fg-border-subtle)',
                          color: 'var(--fg-text-strong)',
                        }}
                      />
                    </div>
                    <span
                      className="fg-mono px-2.5 py-2 rounded-lg text-[12px] shrink-0"
                      style={{
                        backgroundColor: 'var(--fg-primary-tint)',
                        color: 'var(--fg-primary)',
                      }}
                    >
                      {previewDays >= 0 ? `剩余 ${previewDays} 天` : `已过 ${Math.abs(previewDays)} 天`}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[13px]" style={{ color: 'var(--fg-text-primary)' }}>
                    置顶显示在顶部状态栏
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={cdPinned}
                    onClick={() => setCdPinned((v) => !v)}
                    className="relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors"
                    style={
                      cdPinned
                        ? { backgroundColor: 'var(--fg-primary-container)' }
                        : { backgroundColor: 'var(--fg-track-bg)' }
                    }
                  >
                    <span
                      className="inline-block h-3.5 w-3.5 rounded-full mt-[3px] transition-transform"
                      style={{
                        backgroundColor: cdPinned ? 'var(--fg-on-primary)' : 'var(--fg-text-secondary)',
                        transform: cdPinned ? 'translateX(18px)' : 'translateX(3px)',
                      }}
                    />
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleSaveCountdown()}
              className="w-full py-2.5 rounded-xl text-[13px] font-medium cursor-pointer active:scale-[0.98]"
              style={{
                backgroundColor: 'var(--fg-primary-tint)',
                border: '1px solid var(--fg-border-focus)',
                color: 'var(--fg-text-strong)',
              }}
            >
              {editingCountdown ? '更新倒计时' : '保存倒计时'}
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
