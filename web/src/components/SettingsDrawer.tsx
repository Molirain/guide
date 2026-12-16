import { type ChangeEvent, type MouseEvent as ReactMouseEvent, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  CloudUpload,
  Download,
  HardDrive,
  Heart,
  Image as ImageIcon,
  Lock,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { applyThemeMode, setLiveCSSVar } from '@/lib/appearance';
import { api } from '@/lib/api';
import { clearAllOriginDirectHints } from '@/lib/faviconSync';
import {
  clearAllOfflineCaches,
  clearFaviconOfflineCache,
  getOfflineCacheStatus,
  type OfflineCacheStatus,
} from '@/lib/swRegister';
import type {
  AppConfig,
  BingWallpaper,
  ExportBundle,
  SearchBang,
  SuggestionProvider,
  ThemeMode,
  Wallpaper,
} from '@/types';

type WallpaperContextMenu =
  | { kind: 'bing'; x: number; y: number; wp: BingWallpaper; favRecord: Wallpaper | null }
  | { kind: 'local'; x: number; y: number; wp: Wallpaper };

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-0.5">
      <span className="text-[13px]" style={{ color: 'var(--fg-text-primary)' }}>
        {label}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className="relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors duration-150"
        style={
          checked
            ? {
                backgroundColor: 'var(--fg-primary-container)',
                border: '1px solid var(--fg-border-focus)',
              }
            : {
                backgroundColor: 'var(--fg-track-bg)',
                border: '1px solid var(--fg-border-subtle)',
              }
        }
      >
        <span
          className="pointer-events-none inline-block h-3.5 w-3.5 rounded-full transition-transform duration-150 mt-[2px]"
          style={{
            backgroundColor: checked ? 'var(--fg-on-primary)' : 'var(--fg-text-secondary)',
            transform: checked ? 'translateX(17px)' : 'translateX(2px)',
          }}
        />
      </button>
    </div>
  );
}

export function SettingsDrawer() {
  const open = useAppStore((s) => s.settingsOpen);
  const setOpen = useAppStore((s) => s.setSettingsOpen);
  const config = useAppStore((s) => s.config);
  const saveConfig = useAppStore((s) => s.saveConfig);
  const bingWallpapers = useAppStore((s) => s.bingWallpapers);
  const bingHasMore = useAppStore((s) => s.bingHasMore);
  const localWallpapers = useAppStore((s) => s.localWallpapers);
  const refreshBingWallpapers = useAppStore((s) => s.refreshBingWallpapers);
  const uploadWallpaper = useAppStore((s) => s.uploadWallpaper);
  const favoriteBingWallpaper = useAppStore((s) => s.favoriteBingWallpaper);
  const deleteWallpaper = useAppStore((s) => s.deleteWallpaper);
  const exportBackup = useAppStore((s) => s.exportBackup);
  const importBackup = useAppStore((s) => s.importBackup);
  const authStatus = useAppStore((s) => s.authStatus);
  const dataRevision = useAppStore((s) => s.dataRevision);
  const hydrateFromServer = useAppStore((s) => s.hydrateFromServer);
  const setAuthModalOpen = useAppStore((s) => s.setAuthModalOpen);
  const logoutAdmin = useAppStore((s) => s.logoutAdmin);
  const setTelemetryModalOpen = useAppStore((s) => s.setTelemetryModalOpen);
  const showToast = useAppStore((s) => s.showToast);

  const [cacheStatus, setCacheStatus] = useState<OfflineCacheStatus | null>(null);
  const [syncingNow, setSyncingNow] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [resettingIcons, setResettingIcons] = useState(false);
  const [allowHostInput, setAllowHostInput] = useState('');

  useEffect(() => {
    if (!open) return;
    let active = true;
    void getOfflineCacheStatus().then((st) => {
      if (active) setCacheStatus(st);
    });
    return () => {
      active = false;
    };
  }, [open]);

  const handleForceSync = async () => {
    setSyncingNow(true);
    try {
      await hydrateFromServer(true);
      const st = await getOfflineCacheStatus();
      setCacheStatus(st);
      showToast('已从服务端同步最新数据', 'success');
    } finally {
      setSyncingNow(false);
    }
  };

  const handleClearCachesAndReload = async () => {
    setClearingCache(true);
    try {
      await clearAllOfflineCaches();
      clearAllOriginDirectHints();
      useAppStore.setState({ bootstrapETag: '' });
      showToast('本地离线缓存已清空，正在重新加载…', 'info');
      window.setTimeout(() => window.location.reload(), 250);
    } finally {
      setClearingCache(false);
    }
  };

  const handleResetAllFavicons = async () => {
    setResettingIcons(true);
    try {
      try {
        await api.clearFaviconCache();
      } catch {
        // Guest mode without write permission still clears local browser favicon cache.
      }
      await clearFaviconOfflineCache();
      clearAllOriginDirectHints();
      showToast('已重置全部网站图标缓存，正在重新拉取…', 'success');
      window.setTimeout(() => window.location.reload(), 250);
    } finally {
      setResettingIcons(false);
    }
  };

  const normalizeHostDraft = (raw: string): string => {
    let s = raw.trim().toLowerCase();
    if (!s) return '';
    if (s.includes('://')) {
      try {
        s = new URL(s).hostname.toLowerCase();
      } catch {
        return '';
      }
    } else {
      const slash = s.indexOf('/');
      if (slash >= 0) s = s.slice(0, slash);
      const colon = s.indexOf(':');
      if (colon >= 0) s = s.slice(0, colon);
    }
    s = s.trim();
    if (!s || s === '*' || s === '*.') return '';
    const check = s.startsWith('*.') ? s.slice(2) : s;
    if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(check) || check.includes('..')) {
      return '';
    }
    return s;
  };

  const handleAddAllowHost = async () => {
    const cleaned = normalizeHostDraft(allowHostInput);
    if (!cleaned) {
      showToast('请输入合法域名或通配符，例如 *.svc.molirain.com 或 nas.local', 'error');
      return;
    }
    const existing = config.favicon_allow_hosts || [];
    if (existing.includes(cleaned)) {
      setAllowHostInput('');
      showToast(`${cleaned} 已在白名单中`, 'info');
      return;
    }
    setAllowHostInput('');
    await saveConfig({
      ...config,
      favicon_allow_hosts: [...existing, cleaned],
    });
    showToast(`已放行内网图标域名：${cleaned}`, 'success');
  };

  const handleRemoveAllowHost = async (host: string) => {
    const existing = config.favicon_allow_hosts || [];
    await saveConfig({
      ...config,
      favicon_allow_hosts: existing.filter((item) => item !== host),
    });
    showToast(`已移除放行域名：${host}`, 'info');
  };

  // Live 60fps local slider drafts (mutate CSS variables directly without triggering app-wide rerenders)
  const [siteTitle, setSiteTitle] = useState(config.site_title || 'FocusGuide — 个人极简起始页');
  const [blur, setBlur] = useState(config.wallpaper.blur);
  const [dim, setDim] = useState(config.wallpaper.dim);
  const [iconSize, setIconSize] = useState(config.card.icon_size);
  const [borderRadius, setBorderRadius] = useState(config.card.border_radius);
  const [columns, setColumns] = useState(config.card.columns || 6);
  const [gridWidthPct, setGridWidthPct] = useState(config.card.grid_max_width_pct || 94);
  const [gapX, setGapX] = useState(config.card.gap_x ?? 28);
  const [gapY, setGapY] = useState(config.card.gap_y ?? 26);

  const [uploading, setUploading] = useState(false);
  const [refreshingBing, setRefreshingBing] = useState(false);
  const [loadingMoreBing, setLoadingMoreBing] = useState(false);
  const [savingFavUrl, setSavingFavUrl] = useState<string | null>(null);
  const [bingVisibleCount, setBingVisibleCount] = useState(8);
  const [contextMenu, setContextMenu] = useState<WallpaperContextMenu | null>(null);

  // Bang editor state
  const [editingBangIdx, setEditingBangIdx] = useState<number | null>(null);
  const [addingBang, setAddingBang] = useState(false);
  const [bangPrefix, setBangPrefix] = useState('');
  const [bangName, setBangName] = useState('');
  const [bangUrl, setBangUrl] = useState('');

  const wpFileRef = useRef<HTMLInputElement>(null);
  const importFileRef = useRef<HTMLInputElement>(null);
  const sliderSaveTimerRef = useRef<number | null>(null);
  const liveSlidersRef = useRef({
    blur: config.wallpaper.blur,
    dim: config.wallpaper.dim,
    iconSize: config.card.icon_size,
    borderRadius: config.card.border_radius,
    columns: config.card.columns || 6,
    gridWidthPct: config.card.grid_max_width_pct || 94,
    gapX: config.card.gap_x ?? 28,
    gapY: config.card.gap_y ?? 26,
  });

  const favoritedBingWallpapers = useMemo(
    () => localWallpapers.filter((w) => w.source === 'bing_favorite'),
    [localWallpapers],
  );
  const uploadedWallpapers = useMemo(
    () => localWallpapers.filter((w) => w.source !== 'bing_favorite'),
    [localWallpapers],
  );

  useEffect(() => {
    return () => {
      if (sliderSaveTimerRef.current !== null) {
        window.clearTimeout(sliderSaveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    const dismiss = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('mousedown', dismiss);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', dismiss);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  useEffect(() => {
    setSiteTitle(config.site_title || 'FocusGuide — 个人极简起始页');
    setBlur(config.wallpaper.blur);
    setDim(config.wallpaper.dim);
    setIconSize(config.card.icon_size);
    setBorderRadius(config.card.border_radius);
    setColumns(config.card.columns || 6);
    setGridWidthPct(config.card.grid_max_width_pct || 94);
    setGapX(config.card.gap_x ?? 28);
    setGapY(config.card.gap_y ?? 26);
    liveSlidersRef.current = {
      blur: config.wallpaper.blur,
      dim: config.wallpaper.dim,
      iconSize: config.card.icon_size,
      borderRadius: config.card.border_radius,
      columns: config.card.columns || 6,
      gridWidthPct: config.card.grid_max_width_pct || 94,
      gapX: config.card.gap_x ?? 28,
      gapY: config.card.gap_y ?? 26,
    };
  }, [
    config.site_title,
    config.wallpaper.blur,
    config.wallpaper.dim,
    config.card.icon_size,
    config.card.border_radius,
    config.card.columns,
    config.card.grid_max_width_pct,
    config.card.gap_x,
    config.card.gap_y,
  ]);

  if (!open) return null;

  const commitPatch = (patch: (prev: AppConfig) => AppConfig) => {
    void saveConfig(patch(useAppStore.getState().config));
  };

  const commitAllSlidersNow = () => {
    if (sliderSaveTimerRef.current !== null) {
      window.clearTimeout(sliderSaveTimerRef.current);
      sliderSaveTimerRef.current = null;
    }
    const latest = liveSlidersRef.current;
    commitPatch((prev) => ({
      ...prev,
      wallpaper: { ...prev.wallpaper, blur: latest.blur, dim: latest.dim },
      card: {
        ...prev.card,
        icon_size: latest.iconSize,
        border_radius: latest.borderRadius,
        columns: latest.columns,
        grid_max_width_pct: latest.gridWidthPct,
        gap_x: latest.gapX,
        gap_y: latest.gapY,
      },
    }));
  };

  const scheduleSliderCommit = () => {
    if (sliderSaveTimerRef.current !== null) {
      window.clearTimeout(sliderSaveTimerRef.current);
    }
    sliderSaveTimerRef.current = window.setTimeout(() => {
      commitAllSlidersNow();
    }, 180);
  };

  const handleBlurLive = (val: number) => {
    const clamped = Math.max(0, Math.min(32, val));
    setBlur(clamped);
    liveSlidersRef.current.blur = clamped;
    setLiveCSSVar('--fg-wallpaper-blur', `${clamped}px`);
    scheduleSliderCommit();
  };

  const handleDimLive = (val: number) => {
    const clamped = Math.max(0, Math.min(80, val));
    setDim(clamped);
    liveSlidersRef.current.dim = clamped;
    setLiveCSSVar('--fg-wallpaper-dim', String(clamped / 100));
    scheduleSliderCommit();
  };

  const handleIconSizeLive = (val: number) => {
    const clamped = Math.max(40, Math.min(88, val));
    setIconSize(clamped);
    liveSlidersRef.current.iconSize = clamped;
    setLiveCSSVar('--fg-icon-size', `${clamped}px`);
    scheduleSliderCommit();
  };

  const handleRadiusLive = (val: number) => {
    const clamped = Math.max(4, Math.min(28, val));
    setBorderRadius(clamped);
    liveSlidersRef.current.borderRadius = clamped;
    setLiveCSSVar('--fg-card-radius', `${clamped}px`);
    scheduleSliderCommit();
  };

  const handleColumnsLive = (val: number) => {
    const clamped = Math.max(3, Math.min(12, val));
    setColumns(clamped);
    liveSlidersRef.current.columns = clamped;
    setLiveCSSVar('--fg-grid-cols', String(clamped));
    scheduleSliderCommit();
  };

  const handleGridWidthPctLive = (val: number) => {
    const clamped = Math.max(50, Math.min(100, val));
    setGridWidthPct(clamped);
    liveSlidersRef.current.gridWidthPct = clamped;
    setLiveCSSVar('--fg-grid-max-width', `${clamped}vw`);
    scheduleSliderCommit();
  };

  const handleGapXLive = (val: number) => {
    const clamped = Math.max(8, Math.min(96, val));
    setGapX(clamped);
    liveSlidersRef.current.gapX = clamped;
    setLiveCSSVar('--fg-grid-gap-x', `${clamped}px`);
    scheduleSliderCommit();
  };

  const handleGapYLive = (val: number) => {
    const clamped = Math.max(8, Math.min(80, val));
    setGapY(clamped);
    liveSlidersRef.current.gapY = clamped;
    setLiveCSSVar('--fg-grid-gap-y', `${clamped}px`);
    scheduleSliderCommit();
  };

  const applyBingWallpaper = (wp: BingWallpaper) => {
    const full = wp.uhd_url || wp.url;
    commitPatch((prev) => ({
      ...prev,
      wallpaper: {
        ...prev.wallpaper,
        mode: 'bing',
        bing_auto_rotate: false,
        selected_id: '',
        selected_url: full,
      },
    }));
  };

  const applyLocalWallpaper = (wp: Wallpaper) => {
    commitPatch((prev) => ({
      ...prev,
      wallpaper: {
        ...prev.wallpaper,
        mode: 'custom',
        bing_auto_rotate: false,
        selected_id: wp.id,
        selected_url: wp.url,
      },
    }));
  };

  const findFavoriteForBing = (wp: BingWallpaper): Wallpaper | null => {
    const full = wp.uhd_url || wp.url;
    return (
      favoritedBingWallpapers.find((item) => item.source_url === full || item.source_url === wp.url) || null
    );
  };

  const openBingContextMenu = (e: ReactMouseEvent, wp: BingWallpaper) => {
    e.preventDefault();
    const x = Math.min(e.clientX, window.innerWidth - 208);
    const y = Math.min(e.clientY, window.innerHeight - 108);
    setContextMenu({ kind: 'bing', x, y, wp, favRecord: findFavoriteForBing(wp) });
  };

  const openLocalContextMenu = (e: ReactMouseEvent, wp: Wallpaper) => {
    e.preventDefault();
    const x = Math.min(e.clientX, window.innerWidth - 208);
    const y = Math.min(e.clientY, window.innerHeight - 108);
    setContextMenu({ kind: 'local', x, y, wp });
  };

  const handleFavoriteBing = async (wp: BingWallpaper) => {
    const key = wp.uhd_url || wp.url;
    setSavingFavUrl(key);
    try {
      await favoriteBingWallpaper(wp);
    } finally {
      setSavingFavUrl(null);
    }
  };

  const handleLoadMoreBing = async () => {
    if (bingHasMore) {
      setLoadingMoreBing(true);
      try {
        await refreshBingWallpapers(false, true);
      } finally {
        setLoadingMoreBing(false);
      }
    }
    setBingVisibleCount((prev) => prev + 8);
  };

  const handleThemeChange = (mode: ThemeMode) => {
    applyThemeMode(mode);
    commitPatch((prev) => ({ ...prev, theme: mode }));
  };

  const commitSiteTitle = () => {
    const trimmed = siteTitle.trim() || 'FocusGuide — 个人极简起始页';
    setSiteTitle(trimmed);
    if (typeof document !== 'undefined') {
      document.title = trimmed;
    }
    if (trimmed !== config.site_title) {
      commitPatch((prev) => ({ ...prev, site_title: trimmed }));
    }
  };

  const handleToggleSiteName = (show: boolean) => {
    setLiveCSSVar('--fg-show-site-name', show ? 'block' : 'none');
    commitPatch((prev) => ({
      ...prev,
      card: { ...prev.card, show_site_name: show },
    }));
  };

  const handleUploadFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      await uploadWallpaper(file);
    } finally {
      setUploading(false);
    }
  };

  const handleExport = async () => {
    const bundle = await exportBackup();
    if (!bundle) return;
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `focusguide-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已导出全量 JSON 备份', 'success');
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ExportBundle;
      if (!parsed || typeof parsed !== 'object' || !parsed.config) {
        showToast('JSON 格式不合法，缺少 config 字段', 'error');
        return;
      }
      await importBackup(parsed);
    } catch {
      showToast('解析备份 JSON 文件失败', 'error');
    }
  };

  const startEditBang = (idx: number, b: SearchBang) => {
    setAddingBang(false);
    setEditingBangIdx(idx);
    setBangPrefix(b.prefix);
    setBangName(b.name);
    setBangUrl(b.url_template);
  };

  const startAddBang = () => {
    setEditingBangIdx(null);
    setAddingBang(true);
    setBangPrefix('');
    setBangName('');
    setBangUrl('https://example.com/search?q=%s');
  };

  const saveBang = () => {
    const prefix = bangPrefix.trim().toLowerCase().replace(/\s+/g, '');
    const name = bangName.trim() || prefix;
    const urlTemplate = bangUrl.trim();
    if (!prefix || !urlTemplate.includes('%s')) {
      showToast('前缀不能为空，且模板必须包含 %s 占位符', 'error');
      return;
    }

    const next = [...config.search.bangs];
    const item: SearchBang = { prefix, name, url_template: urlTemplate };
    if (editingBangIdx !== null) {
      next[editingBangIdx] = item;
    } else {
      const existing = next.findIndex((x) => x.prefix.toLowerCase() === prefix);
      if (existing >= 0) next[existing] = item;
      else next.push(item);
    }
    setAddingBang(false);
    setEditingBangIdx(null);
    commitPatch((prev) => ({
      ...prev,
      search: { ...prev.search, bangs: next },
    }));
  };

  const deleteBang = (idx: number) => {
    const next = config.search.bangs.filter((_, i) => i !== idx);
    commitPatch((prev) => ({
      ...prev,
      search: { ...prev.search, bangs: next },
    }));
  };

  const activeBingUrl = config.wallpaper.mode === 'bing'
    ? config.wallpaper.bing_auto_rotate
      ? bingWallpapers[0]?.uhd_url || bingWallpapers[0]?.url || ''
      : config.wallpaper.selected_url
    : '';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.14)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      {/* Keep left live-preview canvas unobscured while giving crisp edge separation */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="外观与偏好设置"
        className="fg-glass-modal fg-animate-drawer w-full max-w-[460px] h-dvh flex flex-col"
        style={{
          borderTop: 'none',
          borderRight: 'none',
          borderBottom: 'none',
        }}
      >
        {/* Drawer Header */}
        <div
          className="flex items-center justify-between px-6 py-4 shrink-0"
          style={{ borderBottom: '1px solid var(--fg-divider)' }}
        >
          <h2 className="text-[17px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
            外观与设置
          </h2>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="fg-glass-nested w-8 h-8 rounded-full flex items-center justify-center cursor-pointer active:scale-95"
            style={{ color: 'var(--fg-text-secondary)' }}
            aria-label="关闭设置抽屉"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Sections */}
        <div className="flex-1 overflow-y-auto fg-scroll px-6 py-5 space-y-6">
          {/* 1. 壁纸源 */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3
                className="text-[11px] font-medium uppercase tracking-wider"
                style={{ color: 'var(--fg-text-muted)' }}
              >
                壁纸源
              </h3>
              <button
                type="button"
                onClick={async () => {
                  setRefreshingBing(true);
                  await refreshBingWallpapers(true);
                  setRefreshingBing(false);
                }}
                className="text-[11px] flex items-center gap-1 cursor-pointer hover:opacity-100 opacity-80"
                style={{ color: 'var(--fg-primary)' }}
              >
                <RefreshCw className={`w-3 h-3 ${refreshingBing ? 'animate-spin' : ''}`} />
                <span>刷新 Bing</span>
              </button>
            </div>

            <Toggle
              label="Bing 每日壁纸自动轮换"
              checked={config.wallpaper.mode === 'bing' && config.wallpaper.bing_auto_rotate}
              onChange={(checked) =>
                commitPatch((prev) => ({
                  ...prev,
                  wallpaper: {
                    ...prev.wallpaper,
                    mode: 'bing',
                    bing_auto_rotate: checked,
                    selected_id: checked ? '' : prev.wallpaper.selected_id,
                    selected_url: checked ? '' : bingWallpapers[0]?.uhd_url || bingWallpapers[0]?.url || prev.wallpaper.selected_url,
                  },
                }))
              }
            />

            {/* Bing Daily & Historical Wallpaper Grid (Right-click to favorite locally) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[12px]" style={{ color: 'var(--fg-text-secondary)' }}>
                <span>Bing 每日与历史壁纸</span>
                <span className="text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                  右键收藏到本地 · {Math.min(bingVisibleCount, bingWallpapers.length)}/{bingWallpapers.length}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {bingWallpapers.slice(0, bingVisibleCount).map((wp, idx) => {
                  const full = wp.uhd_url || wp.url;
                  const isSelected =
                    config.wallpaper.mode === 'bing' &&
                    (config.wallpaper.bing_auto_rotate ? idx === 0 : activeBingUrl === full || activeBingUrl === wp.url);
                  const favRecord = findFavoriteForBing(wp);
                  const isSaving = savingFavUrl === full;
                  return (
                    <button
                      key={`${wp.start_date}-${idx}`}
                      type="button"
                      onClick={() => applyBingWallpaper(wp)}
                      onContextMenu={(e) => openBingContextMenu(e, wp)}
                      className="relative aspect-[16/10] rounded-lg overflow-hidden cursor-pointer transition-all"
                      style={{
                        border: isSelected ? '2px solid var(--fg-primary)' : '1px solid var(--fg-border-subtle)',
                        opacity: isSaving ? 0.6 : 1,
                      }}
                      title={`${wp.title}\n${wp.copyright}\n（左键设为壁纸，右键收藏到本地）`}
                    >
                      <img
                        src={wp.url}
                        alt={wp.title}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                      {favRecord && (
                        <span
                          className="absolute bottom-1 left-1 w-4 h-4 rounded-full flex items-center justify-center"
                          style={{ backgroundColor: 'rgba(15, 20, 26, 0.72)', color: 'var(--fg-error)' }}
                          title="已收藏到本地"
                        >
                          <Heart className="w-2.5 h-2.5 fill-current" />
                        </span>
                      )}
                      {isSelected && (
                        <span
                          className="absolute top-1 right-1 w-4 h-4 rounded-full flex items-center justify-center"
                          style={{ backgroundColor: 'var(--fg-primary)', color: 'var(--fg-on-primary)' }}
                        >
                          <Check className="w-2.5 h-2.5" strokeWidth={3} />
                        </span>
                      )}
                    </button>
                  );
                })}
                {bingWallpapers.length === 0 && (
                  <div
                    className="col-span-4 py-4 rounded-xl text-center text-[12px]"
                    style={{
                      backgroundColor: 'var(--fg-glass-nested-bg)',
                      color: 'var(--fg-text-muted)',
                    }}
                  >
                    暂未获取到 Bing 壁纸（请确认后端已启动）
                  </div>
                )}
              </div>

              {bingWallpapers.length > 0 &&
                (bingHasMore || bingVisibleCount < bingWallpapers.length ? (
                  <button
                    type="button"
                    onClick={() => void handleLoadMoreBing()}
                    disabled={loadingMoreBing}
                    className="w-full py-1.5 px-3 rounded-xl text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors hover:bg-white/5"
                    style={{
                      backgroundColor: 'var(--fg-glass-nested-bg)',
                      border: '1px solid var(--fg-border-subtle)',
                      color: 'var(--fg-text-secondary)',
                    }}
                  >
                    <ChevronDown className={`w-3.5 h-3.5 ${loadingMoreBing ? 'animate-bounce' : ''}`} />
                    <span>{loadingMoreBing ? '正在加载更多历史壁纸...' : '加载更多历史壁纸'}</span>
                  </button>
                ) : (
                  <div className="text-[11px] text-center" style={{ color: 'var(--fg-text-muted)' }}>
                    已展示全部可用历史（共 {bingWallpapers.length} 张，后续每日自动累积归档）
                  </div>
                ))}
            </div>

            {/* Favorited Bing Wallpapers (Saved Locally, Right-click to delete) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[12px]" style={{ color: 'var(--fg-text-secondary)' }}>
                <span className="flex items-center gap-1.5">
                  <Heart className="w-3.5 h-3.5" style={{ color: 'var(--fg-error)' }} />
                  <span>收藏的 Bing 壁纸（{favoritedBingWallpapers.length}）</span>
                </span>
                <span className="text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                  本地保存 · 右键删除
                </span>
              </div>
              {favoritedBingWallpapers.length > 0 ? (
                <div className="grid grid-cols-4 gap-2">
                  {favoritedBingWallpapers.map((wp) => {
                    const isSelected =
                      config.wallpaper.mode === 'custom' &&
                      (config.wallpaper.selected_id === wp.id || config.wallpaper.selected_url === wp.url);
                    return (
                      <div
                        key={wp.id}
                        onContextMenu={(e) => openLocalContextMenu(e, wp)}
                        className="group relative aspect-[16/10] rounded-lg overflow-hidden"
                        style={{
                          border: isSelected ? '2px solid var(--fg-primary)' : '1px solid var(--fg-border-subtle)',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => applyLocalWallpaper(wp)}
                          className="w-full h-full cursor-pointer block"
                          title={`${wp.original_name}\n（左键设为壁纸，右键删除本地收藏）`}
                        >
                          <img src={wp.url} alt={wp.original_name} loading="lazy" className="w-full h-full object-cover" />
                        </button>
                        {isSelected && (
                          <span
                            className="pointer-events-none absolute top-1 left-1 w-4 h-4 rounded-full flex items-center justify-center"
                            style={{ backgroundColor: 'var(--fg-primary)', color: 'var(--fg-on-primary)' }}
                          >
                            <Check className="w-2.5 h-2.5" strokeWidth={3} />
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => void deleteWallpaper(wp.id)}
                          className="opacity-0 group-hover:opacity-100 absolute top-1 right-1 w-5 h-5 rounded-full flex items-center justify-center cursor-pointer transition-opacity"
                          style={{
                            backgroundColor: 'rgba(15, 20, 26, 0.78)',
                            color: 'var(--fg-error)',
                          }}
                          title="删除本地收藏"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div
                  className="py-3 px-3 rounded-xl text-[11px] text-center"
                  style={{
                    backgroundColor: 'var(--fg-glass-nested-bg)',
                    color: 'var(--fg-text-muted)',
                  }}
                >
                  在上方 Bing 壁纸上点击鼠标右键即可永久收藏到本地
                </div>
              )}
            </div>

            {/* User Uploaded Local Wallpapers (Right-click to delete) */}
            {uploadedWallpapers.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[12px]" style={{ color: 'var(--fg-text-secondary)' }}>
                  <span className="flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5" style={{ color: 'var(--fg-primary)' }} />
                    <span>自己上传的壁纸（{uploadedWallpapers.length}）</span>
                  </span>
                  <span className="text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                    本地保存 · 右键删除
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {uploadedWallpapers.map((wp) => {
                    const isSelected =
                      config.wallpaper.mode === 'custom' &&
                      (config.wallpaper.selected_id === wp.id || config.wallpaper.selected_url === wp.url);
                    return (
                      <div
                        key={wp.id}
                        onContextMenu={(e) => openLocalContextMenu(e, wp)}
                        className="group relative aspect-[16/10] rounded-lg overflow-hidden"
                        style={{
                          border: isSelected ? '2px solid var(--fg-primary)' : '1px solid var(--fg-border-subtle)',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => applyLocalWallpaper(wp)}
                          className="w-full h-full cursor-pointer block"
                          title={`${wp.original_name}\n（左键设为壁纸，右键删除）`}
                        >
                          <img src={wp.url} alt={wp.original_name} loading="lazy" className="w-full h-full object-cover" />
                        </button>
                        {isSelected && (
                          <span
                            className="pointer-events-none absolute top-1 left-1 w-4 h-4 rounded-full flex items-center justify-center"
                            style={{ backgroundColor: 'var(--fg-primary)', color: 'var(--fg-on-primary)' }}
                          >
                            <Check className="w-2.5 h-2.5" strokeWidth={3} />
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => void deleteWallpaper(wp.id)}
                          className="opacity-0 group-hover:opacity-100 absolute top-1 right-1 w-5 h-5 rounded-full flex items-center justify-center cursor-pointer transition-opacity"
                          style={{
                            backgroundColor: 'rgba(15, 20, 26, 0.78)',
                            color: 'var(--fg-error)',
                          }}
                          title="删除壁纸"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Custom Upload Dropzone */}
            <input
              ref={wpFileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif"
              onChange={(e) => void handleUploadFile(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => wpFileRef.current?.click()}
              disabled={uploading}
              className="w-full rounded-xl px-4 py-3 flex items-center gap-3 text-left cursor-pointer transition-colors hover:bg-white/5"
              style={{
                border: '1px dashed var(--fg-border-hover)',
                backgroundColor: 'var(--fg-glass-nested-bg)',
              }}
            >
              <div
                className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--fg-primary-tint)',
                  color: 'var(--fg-primary)',
                }}
              >
                <CloudUpload className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
                  {uploading ? '正在上传壁纸...' : '上传自定义壁纸'}
                </div>
                <div className="text-[11px] truncate" style={{ color: 'var(--fg-text-muted)' }}>
                  点击选择 JPG / PNG / WebP / AVIF 图片
                </div>
              </div>
            </button>
          </section>

          <div className="h-px" style={{ backgroundColor: 'var(--fg-divider)' }} />

          {/* 2. 背景微调 (60fps Live CSS Vars) */}
          <section className="space-y-3.5">
            <h3
              className="text-[11px] font-medium uppercase tracking-wider"
              style={{ color: 'var(--fg-text-muted)' }}
            >
              背景微调（实时 60fps 预览）
            </h3>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[13px]">
                <label htmlFor="fg-blur-slider" style={{ color: 'var(--fg-text-primary)' }}>
                  背景模糊度 (Blur)
                </label>
                <span className="fg-mono text-[12px]" style={{ color: 'var(--fg-primary)' }}>
                  {blur} px
                </span>
              </div>
              <input
                id="fg-blur-slider"
                type="range"
                min={0}
                max={32}
                step={1}
                value={blur}
                onChange={(e) => handleBlurLive(Number(e.target.value))}
                onPointerUp={commitAllSlidersNow}
                onKeyUp={commitAllSlidersNow}
                className="fg-slider"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[13px]">
                <label htmlFor="fg-dim-slider" style={{ color: 'var(--fg-text-primary)' }}>
                  暗度遮罩 (Dim)
                </label>
                <span className="fg-mono text-[12px]" style={{ color: 'var(--fg-primary)' }}>
                  {dim}%
                </span>
              </div>
              <input
                id="fg-dim-slider"
                type="range"
                min={0}
                max={80}
                step={1}
                value={dim}
                onChange={(e) => handleDimLive(Number(e.target.value))}
                onPointerUp={commitAllSlidersNow}
                onKeyUp={commitAllSlidersNow}
                className="fg-slider"
              />
            </div>
          </section>

          <div className="h-px" style={{ backgroundColor: 'var(--fg-divider)' }} />

          {/* 3. 外观与卡片 */}
          <section className="space-y-3.5">
            <h3
              className="text-[11px] font-medium uppercase tracking-wider"
              style={{ color: 'var(--fg-text-muted)' }}
            >
              外观、卡片与小组件
            </h3>

            {/* Customizable Browser Tab Title */}
            <div className="space-y-1.5">
              <label htmlFor="fg-site-title-input" className="block text-[13px]" style={{ color: 'var(--fg-text-primary)' }}>
                浏览器标签页标题
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="fg-site-title-input"
                  type="text"
                  maxLength={80}
                  value={siteTitle}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSiteTitle(val);
                    if (typeof document !== 'undefined' && val.trim()) {
                      document.title = val.trim();
                    }
                  }}
                  onBlur={commitSiteTitle}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder="FocusGuide — 个人极简起始页"
                  className="flex-1 min-w-0 rounded-xl px-3 py-1.5 text-[13px] outline-none"
                  style={{
                    backgroundColor: 'var(--fg-glass-nested-bg)',
                    border: '1px solid var(--fg-border-subtle)',
                    color: 'var(--fg-text-strong)',
                  }}
                />
                <button
                  type="button"
                  onClick={commitSiteTitle}
                  disabled={siteTitle.trim() === (config.site_title || '').trim()}
                  className="px-3 py-1.5 rounded-xl text-[12px] font-medium cursor-pointer shrink-0 disabled:opacity-45"
                  style={{
                    backgroundColor: 'var(--fg-primary-tint)',
                    border: '1px solid var(--fg-border-focus)',
                    color: 'var(--fg-primary)',
                  }}
                >
                  保存
                </button>
              </div>
            </div>

            {/* Theme Segmented Control */}
            <div
              className="grid grid-cols-3 gap-1 p-1 rounded-xl text-[13px]"
              style={{
                backgroundColor: 'var(--fg-glass-nested-bg)',
                border: '1px solid var(--fg-border-subtle)',
              }}
            >
              {(
                [
                  ['light', '浅色'],
                  ['dark', '深色'],
                  ['system', '跟随系统'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => handleThemeChange(mode)}
                  className="py-1.5 rounded-lg font-medium cursor-pointer transition-colors"
                  style={
                    config.theme === mode
                      ? {
                          backgroundColor: 'var(--fg-primary-tint)',
                          border: '1px solid var(--fg-border-focus)',
                          color: 'var(--fg-primary)',
                        }
                      : { color: 'var(--fg-text-secondary)' }
                  }
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[13px]">
                <label htmlFor="fg-size-slider" style={{ color: 'var(--fg-text-primary)' }}>
                  图标尺寸
                </label>
                <span className="fg-mono text-[12px]" style={{ color: 'var(--fg-primary)' }}>
                  {iconSize} px
                </span>
              </div>
              <input
                id="fg-size-slider"
                type="range"
                min={40}
                max={88}
                step={2}
                value={iconSize}
                onChange={(e) => handleIconSizeLive(Number(e.target.value))}
                onPointerUp={commitAllSlidersNow}
                onKeyUp={commitAllSlidersNow}
                className="fg-slider"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[13px]">
                <label htmlFor="fg-radius-slider" style={{ color: 'var(--fg-text-primary)' }}>
                  卡片圆角
                </label>
                <span className="fg-mono text-[12px]" style={{ color: 'var(--fg-primary)' }}>
                  {borderRadius} px
                </span>
              </div>
              <input
                id="fg-radius-slider"
                type="range"
                min={4}
                max={28}
                step={2}
                value={borderRadius}
                onChange={(e) => handleRadiusLive(Number(e.target.value))}
                onPointerUp={commitAllSlidersNow}
                onKeyUp={commitAllSlidersNow}
                className="fg-slider"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[13px]">
                <label htmlFor="fg-cols-slider" style={{ color: 'var(--fg-text-primary)' }}>
                  每排图标数量
                </label>
                <span className="fg-mono text-[12px]" style={{ color: 'var(--fg-primary)' }}>
                  {columns} 个/排
                </span>
              </div>
              <input
                id="fg-cols-slider"
                type="range"
                min={3}
                max={12}
                step={1}
                value={columns}
                onChange={(e) => handleColumnsLive(Number(e.target.value))}
                onPointerUp={commitAllSlidersNow}
                onKeyUp={commitAllSlidersNow}
                className="fg-slider"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[13px]">
                <label htmlFor="fg-width-slider" style={{ color: 'var(--fg-text-primary)' }}>
                  最大展开屏宽
                </label>
                <span className="fg-mono text-[12px]" style={{ color: 'var(--fg-primary)' }}>
                  {gridWidthPct}%
                </span>
              </div>
              <input
                id="fg-width-slider"
                type="range"
                min={50}
                max={100}
                step={2}
                value={gridWidthPct}
                onChange={(e) => handleGridWidthPctLive(Number(e.target.value))}
                onPointerUp={commitAllSlidersNow}
                onKeyUp={commitAllSlidersNow}
                className="fg-slider"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[12px]">
                  <label htmlFor="fg-gapx-slider" style={{ color: 'var(--fg-text-primary)' }}>
                    水平间距
                  </label>
                  <span className="fg-mono text-[11px]" style={{ color: 'var(--fg-primary)' }}>
                    {gapX} px
                  </span>
                </div>
                <input
                  id="fg-gapx-slider"
                  type="range"
                  min={8}
                  max={96}
                  step={2}
                  value={gapX}
                  onChange={(e) => handleGapXLive(Number(e.target.value))}
                  onPointerUp={commitAllSlidersNow}
                  onKeyUp={commitAllSlidersNow}
                  className="fg-slider"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[12px]">
                  <label htmlFor="fg-gapy-slider" style={{ color: 'var(--fg-text-primary)' }}>
                    垂直间距
                  </label>
                  <span className="fg-mono text-[11px]" style={{ color: 'var(--fg-primary)' }}>
                    {gapY} px
                  </span>
                </div>
                <input
                  id="fg-gapy-slider"
                  type="range"
                  min={8}
                  max={80}
                  step={2}
                  value={gapY}
                  onChange={(e) => handleGapYLive(Number(e.target.value))}
                  onPointerUp={commitAllSlidersNow}
                  onKeyUp={commitAllSlidersNow}
                  className="fg-slider"
                />
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <Toggle
                label="显示网站名称"
                checked={config.card.show_site_name}
                onChange={handleToggleSiteName}
              />
              <Toggle
                label="显示服务器探针状态胶囊"
                checked={config.widgets.show_telemetry}
                onChange={(v) =>
                  commitPatch((prev) => ({ ...prev, widgets: { ...prev.widgets, show_telemetry: v } }))
                }
              />
              <Toggle
                label="显示天气小组件"
                checked={config.weather.enabled}
                onChange={(v) =>
                  commitPatch((prev) => ({ ...prev, weather: { ...prev.weather, enabled: v } }))
                }
              />
              <Toggle
                label="显示番茄钟"
                checked={config.widgets.show_pomodoro}
                onChange={(v) =>
                  commitPatch((prev) => ({ ...prev, widgets: { ...prev.widgets, show_pomodoro: v } }))
                }
              />
              <Toggle
                label="显示待办与便签"
                checked={config.widgets.show_todo}
                onChange={(v) =>
                  commitPatch((prev) => ({ ...prev, widgets: { ...prev.widgets, show_todo: v } }))
                }
              />
              <Toggle
                label="显示计划面板"
                checked={config.widgets.show_planner ?? true}
                onChange={(v) =>
                  commitPatch((prev) => ({ ...prev, widgets: { ...prev.widgets, show_planner: v } }))
                }
              />
            </div>
          </section>

          <div className="h-px" style={{ backgroundColor: 'var(--fg-divider)' }} />

          {/* 4. 搜索联想源与快捷前缀（Bang） */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3
                className="text-[11px] font-medium uppercase tracking-wider"
                style={{ color: 'var(--fg-text-muted)' }}
              >
                搜索联想与快捷前缀 (Bang)
              </h3>
              <button
                type="button"
                onClick={startAddBang}
                className="text-[12px] font-medium flex items-center gap-0.5 cursor-pointer"
                style={{ color: 'var(--fg-primary)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>新增</span>
              </button>
            </div>

            {/* Suggestion Provider Selector */}
            <div className="flex items-center justify-between gap-2 text-[13px]">
              <span style={{ color: 'var(--fg-text-primary)' }}>联想词源（JSONP）</span>
              <div
                className="inline-flex p-0.5 rounded-lg text-[12px]"
                style={{
                  backgroundColor: 'var(--fg-glass-nested-bg)',
                  border: '1px solid var(--fg-border-subtle)',
                }}
              >
                {(
                  [
                    ['bing', 'Bing'],
                    ['baidu', '百度'],
                  ] as [SuggestionProvider, string][]
                ).map(([prov, label]) => (
                  <button
                    key={prov}
                    type="button"
                    onClick={() =>
                      commitPatch((prev) => ({
                        ...prev,
                        search: { ...prev.search, suggestion_provider: prov },
                      }))
                    }
                    className="px-3 py-1 rounded-md font-medium cursor-pointer transition-colors"
                    style={
                      config.search.suggestion_provider === prov
                        ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
                        : { color: 'var(--fg-text-secondary)' }
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Inline Bang Add/Edit Editor */}
            {(addingBang || editingBangIdx !== null) && (
              <div className="fg-glass-nested rounded-xl p-3 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={bangPrefix}
                    onChange={(e) => setBangPrefix(e.target.value)}
                    placeholder="前缀（如 gh）"
                    className="rounded-lg px-2.5 py-1.5 text-[12px] fg-mono outline-none"
                    style={{
                      backgroundColor: 'var(--fg-glass-base-bg)',
                      border: '1px solid var(--fg-border-subtle)',
                      color: 'var(--fg-text-strong)',
                    }}
                  />
                  <input
                    type="text"
                    value={bangName}
                    onChange={(e) => setBangName(e.target.value)}
                    placeholder="名称（如 GitHub）"
                    className="rounded-lg px-2.5 py-1.5 text-[12px] outline-none"
                    style={{
                      backgroundColor: 'var(--fg-glass-base-bg)',
                      border: '1px solid var(--fg-border-subtle)',
                      color: 'var(--fg-text-strong)',
                    }}
                  />
                </div>
                <input
                  type="text"
                  value={bangUrl}
                  onChange={(e) => setBangUrl(e.target.value)}
                  placeholder="https://github.com/search?q=%s"
                  className="w-full rounded-lg px-2.5 py-1.5 text-[12px] fg-mono outline-none"
                  style={{
                    backgroundColor: 'var(--fg-glass-base-bg)',
                    border: '1px solid var(--fg-border-subtle)',
                    color: 'var(--fg-text-strong)',
                  }}
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAddingBang(false);
                      setEditingBangIdx(null);
                    }}
                    className="px-2.5 py-1 rounded-md text-[12px] cursor-pointer"
                    style={{ color: 'var(--fg-text-secondary)' }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={saveBang}
                    className="px-3 py-1 rounded-md text-[12px] font-medium cursor-pointer"
                    style={{
                      backgroundColor: 'var(--fg-primary-tint)',
                      color: 'var(--fg-primary)',
                    }}
                  >
                    保存前缀
                  </button>
                </div>
              </div>
            )}

            <div
              className="rounded-xl overflow-hidden"
              style={{
                backgroundColor: 'var(--fg-glass-nested-bg)',
                border: '1px solid var(--fg-border-subtle)',
              }}
            >
              {config.search.bangs.map((b, idx) => (
                <div
                  key={`${b.prefix}-${idx}`}
                  className="flex items-center justify-between gap-2 px-3.5 py-2 text-[12px]"
                  style={idx > 0 ? { borderTop: '1px solid var(--fg-divider)' } : undefined}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="px-2 py-0.5 rounded-full fg-mono text-[11px] shrink-0"
                      style={{
                        backgroundColor: 'var(--fg-primary-tint)',
                        color: 'var(--fg-primary)',
                      }}
                    >
                      {b.prefix}
                    </span>
                    <span className="font-medium shrink-0" style={{ color: 'var(--fg-text-primary)' }}>
                      {b.name}
                    </span>
                    <span className="truncate text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                      {b.url_template.replace(/^https?:\/\//, '')}
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEditBang(idx, b)}
                      className="p-1 rounded cursor-pointer hover:bg-white/10"
                      style={{ color: 'var(--fg-text-secondary)' }}
                      title="编辑"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteBang(idx)}
                      className="p-1 rounded cursor-pointer hover:bg-white/10"
                      style={{ color: 'var(--fg-error)' }}
                      title="删除"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <div className="h-px" style={{ backgroundColor: 'var(--fg-divider)' }} />

          {/* 5. 数据备份、节点管理与管理员鉴权 */}
          <section className="space-y-3 pb-4">
            <h3
              className="text-[11px] font-medium uppercase tracking-wider"
              style={{ color: 'var(--fg-text-muted)' }}
            >
              数据备份与安全管理
            </h3>

            <input
              ref={importFileRef}
              type="file"
              accept="application/json"
              onChange={(e) => void handleImportFile(e)}
              className="hidden"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => void handleExport()}
                className="fg-glass-nested py-2 px-3 rounded-xl text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer hover:opacity-95"
                style={{ color: 'var(--fg-text-primary)' }}
              >
                <Download className="w-3.5 h-3.5" style={{ color: 'var(--fg-primary)' }} />
                <span>导出数据 (JSON)</span>
              </button>
              <button
                type="button"
                onClick={() => importFileRef.current?.click()}
                className="fg-glass-nested py-2 px-3 rounded-xl text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer hover:opacity-95"
                style={{ color: 'var(--fg-text-primary)' }}
              >
                <Upload className="w-3.5 h-3.5" style={{ color: 'var(--fg-primary)' }} />
                <span>导入数据 (JSON)</span>
              </button>
            </div>

            {/* Quick Telemetry Node Manager Trigger */}
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setTelemetryModalOpen(true);
              }}
              className="w-full fg-glass-nested px-4 py-2.5 rounded-xl flex items-center justify-between text-[13px] cursor-pointer hover:opacity-95"
              style={{ color: 'var(--fg-text-primary)' }}
            >
              <span className="flex items-center gap-2">
                <Server className="w-4 h-4" style={{ color: 'var(--fg-primary)' }} />
                <span>服务器探针与节点管理</span>
              </span>
              <span className="text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                打开面板 →
              </span>
            </button>

            {/* Internal / Self-Hosted Favicon Allowlist (Hot-Reloaded) */}
            <div className="fg-glass-nested rounded-xl px-4 py-3 space-y-2.5">
              <div>
                <div className="text-[13px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
                  内网图标抓取白名单
                </div>
                <div className="text-[11px] leading-relaxed mt-0.5" style={{ color: 'var(--fg-text-muted)' }}>
                  默认防 SSRF 会拦截解析到内网 IP 的站点；在此放行自建域名（支持 <code className="fg-mono">*.example.com</code>），保存即刻生效。
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={allowHostInput}
                  onChange={(e) => setAllowHostInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddAllowHost();
                    }
                  }}
                  placeholder="*.svc.molirain.com 或 nas.local"
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-lg text-[12px] fg-mono outline-none"
                  style={{
                    backgroundColor: 'var(--fg-glass-base-bg)',
                    border: '1px solid var(--fg-border-subtle)',
                    color: 'var(--fg-text-strong)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => void handleAddAllowHost()}
                  className="h-8 px-3 rounded-lg text-[12px] font-medium flex items-center gap-1 cursor-pointer shrink-0"
                  style={{
                    backgroundColor: 'var(--fg-primary-tint)',
                    border: '1px solid var(--fg-border-focus)',
                    color: 'var(--fg-primary)',
                  }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>添加</span>
                </button>
              </div>

              {(config.favicon_allow_hosts || []).length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {(config.favicon_allow_hosts || []).map((host) => (
                    <span
                      key={host}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] fg-mono"
                      style={{
                        backgroundColor: 'var(--fg-glass-base-bg)',
                        border: '1px solid var(--fg-border-subtle)',
                        color: 'var(--fg-text-primary)',
                      }}
                    >
                      <span>{host}</span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveAllowHost(host)}
                        className="opacity-65 hover:opacity-100 cursor-pointer"
                        aria-label={`移除 ${host}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <div className="text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                  暂无前端自定义白名单（环境变量 FAVICON_ALLOW_HOSTS 同样会自动生效）
                </div>
              )}
            </div>

            {/* Offline Instant-Start Cache & Live Sync Status */}
            <div className="fg-glass-nested rounded-xl px-4 py-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: 'var(--fg-glass-base-bg)',
                      color: cacheStatus?.active ? 'var(--fg-status-online)' : 'var(--fg-primary)',
                    }}
                  >
                    <HardDrive className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium flex items-center gap-2" style={{ color: 'var(--fg-text-strong)' }}>
                      <span>离线秒开与后台同步</span>
                      {dataRevision > 0 && (
                        <span
                          className="fg-mono text-[10px] px-1.5 py-0.5 rounded"
                          style={{
                            backgroundColor: 'var(--fg-glass-base-bg)',
                            color: 'var(--fg-text-muted)',
                          }}
                        >
                          rev #{dataRevision}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--fg-text-muted)' }}>
                      {cacheStatus?.active
                        ? `SW 已驻留${cacheStatus.persisted ? ' · 持久存储' : ''} · 壁纸 ${cacheStatus.mediaCount} / 图标 ${cacheStatus.faviconCount}${
                            cacheStatus.usageBytes !== null
                              ? ` · ${(cacheStatus.usageBytes / (1024 * 1024)).toFixed(1)} MB`
                              : ''
                          }`
                        : 'SWR 本地快照已启用 · ETag 304 静默比对 + WS 实时推送'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={syncingNow}
                  onClick={() => void handleForceSync()}
                  className="px-3 py-1.5 rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--fg-glass-base-bg)',
                    border: '1px solid var(--fg-border-subtle)',
                    color: 'var(--fg-text-primary)',
                  }}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} style={{ color: 'var(--fg-primary)' }} />
                  <span>{syncingNow ? '同步中…' : '立即同步'}</span>
                </button>
                <button
                  type="button"
                  disabled={clearingCache}
                  onClick={() => void handleClearCachesAndReload()}
                  className="px-3 py-1.5 rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--fg-glass-base-bg)',
                    border: '1px solid var(--fg-border-subtle)',
                    color: 'var(--fg-text-secondary)',
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{clearingCache ? '清理中…' : '清理本地缓存'}</span>
                </button>
              </div>
              <button
                type="button"
                disabled={resettingIcons}
                onClick={() => void handleResetAllFavicons()}
                className="w-full px-3 py-1.5 rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--fg-glass-base-bg)',
                  border: '1px solid var(--fg-border-subtle)',
                  color: 'var(--fg-text-secondary)',
                }}
              >
                <ImageIcon className="w-3.5 h-3.5" style={{ color: 'var(--fg-primary)' }} />
                <span>{resettingIcons ? '重置中…' : '重置全部图标缓存（清除旧图并重抓）'}</span>
              </button>
            </div>

            {/* Admin Auth Status Row */}
            <div className="fg-glass-nested rounded-xl px-4 py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: 'var(--fg-glass-base-bg)',
                    color: authStatus.authenticated ? 'var(--fg-status-online)' : 'var(--fg-tertiary)',
                  }}
                >
                  {authStatus.authenticated ? <ShieldCheck className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
                    管理员鉴权
                  </div>
                  <div className="text-[11px] truncate" style={{ color: 'var(--fg-text-muted)' }}>
                    {!authStatus.auth_required
                      ? '单机免密模式 · 可直接编辑'
                      : authStatus.authenticated
                        ? '已解锁 · 完整读写权限'
                        : '未解锁 · 只读访客模式'}
                  </div>
                </div>
              </div>

              {authStatus.auth_required &&
                (authStatus.authenticated ? (
                  <button
                    type="button"
                    onClick={() => void logoutAdmin()}
                    className="px-3 py-1 rounded-full text-[12px] flex items-center gap-1 cursor-pointer shrink-0"
                    style={{
                      backgroundColor: 'var(--fg-glass-base-bg)',
                      border: '1px solid var(--fg-border-subtle)',
                      color: 'var(--fg-text-secondary)',
                    }}
                  >
                    <LogOut className="w-3 h-3" />
                    <span>退出</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAuthModalOpen(true)}
                    className="px-3 py-1 rounded-full text-[12px] font-medium cursor-pointer shrink-0"
                    style={{
                      backgroundColor: 'var(--fg-primary-tint)',
                      border: '1px solid var(--fg-border-focus)',
                      color: 'var(--fg-primary)',
                    }}
                  >
                    验证解锁
                  </button>
                ))}
            </div>
          </section>
        </div>
      </aside>

      {/* Right-Click Context Menu for Bing & Local Wallpapers */}
      {contextMenu && typeof document !== 'undefined'
        ? createPortal(
            <div
              role="menu"
              onMouseDown={(e) => e.stopPropagation()}
              className="fg-glass-modal fixed z-[70] min-w-[192px] rounded-xl p-1.5 shadow-2xl text-[12px]"
              style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
            >
              {contextMenu.kind === 'bing' ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      applyBingWallpaper(contextMenu.wp);
                      setContextMenu(null);
                    }}
                    className="w-full px-3 py-2 rounded-lg flex items-center gap-2 text-left cursor-pointer transition-colors hover:bg-white/10"
                    style={{ color: 'var(--fg-text-primary)' }}
                  >
                    <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-primary)' }} />
                    <span>设为当前壁纸</span>
                  </button>
                  {contextMenu.favRecord ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const targetId = contextMenu.favRecord!.id;
                        setContextMenu(null);
                        void deleteWallpaper(targetId);
                      }}
                      className="w-full px-3 py-2 rounded-lg flex items-center gap-2 text-left cursor-pointer transition-colors hover:bg-white/10"
                      style={{ color: 'var(--fg-error)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>取消收藏（删除本地）</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const targetWp = contextMenu.wp;
                        setContextMenu(null);
                        void handleFavoriteBing(targetWp);
                      }}
                      className="w-full px-3 py-2 rounded-lg flex items-center gap-2 text-left cursor-pointer transition-colors hover:bg-white/10"
                      style={{ color: 'var(--fg-text-primary)' }}
                    >
                      <Heart className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-error)' }} />
                      <span>收藏到本地列表</span>
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      applyLocalWallpaper(contextMenu.wp);
                      setContextMenu(null);
                    }}
                    className="w-full px-3 py-2 rounded-lg flex items-center gap-2 text-left cursor-pointer transition-colors hover:bg-white/10"
                    style={{ color: 'var(--fg-text-primary)' }}
                  >
                    <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-primary)' }} />
                    <span>设为当前壁纸</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const targetId = contextMenu.wp.id;
                      setContextMenu(null);
                      void deleteWallpaper(targetId);
                    }}
                    className="w-full px-3 py-2 rounded-lg flex items-center gap-2 text-left cursor-pointer transition-colors hover:bg-white/10"
                    style={{ color: 'var(--fg-error)' }}
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{contextMenu.wp.source === 'bing_favorite' ? '删除本地收藏' : '删除本地壁纸'}</span>
                  </button>
                </>
              )}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
