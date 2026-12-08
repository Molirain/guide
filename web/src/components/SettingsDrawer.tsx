import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import {
  Check,
  CloudUpload,
  Download,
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
import type { AppConfig, ExportBundle, SearchBang, SuggestionProvider, ThemeMode } from '@/types';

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
  const localWallpapers = useAppStore((s) => s.localWallpapers);
  const refreshBingWallpapers = useAppStore((s) => s.refreshBingWallpapers);
  const uploadWallpaper = useAppStore((s) => s.uploadWallpaper);
  const deleteWallpaper = useAppStore((s) => s.deleteWallpaper);
  const exportBackup = useAppStore((s) => s.exportBackup);
  const importBackup = useAppStore((s) => s.importBackup);
  const authStatus = useAppStore((s) => s.authStatus);
  const setAuthModalOpen = useAppStore((s) => s.setAuthModalOpen);
  const logoutAdmin = useAppStore((s) => s.logoutAdmin);
  const setTelemetryModalOpen = useAppStore((s) => s.setTelemetryModalOpen);
  const showToast = useAppStore((s) => s.showToast);

  // Live 60fps local slider drafts (mutate CSS variables directly without triggering app-wide rerenders)
  const [blur, setBlur] = useState(config.wallpaper.blur);
  const [dim, setDim] = useState(config.wallpaper.dim);
  const [iconSize, setIconSize] = useState(config.card.icon_size);
  const [borderRadius, setBorderRadius] = useState(config.card.border_radius);

  const [uploading, setUploading] = useState(false);
  const [refreshingBing, setRefreshingBing] = useState(false);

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
  });

  useEffect(() => {
    return () => {
      if (sliderSaveTimerRef.current !== null) {
        window.clearTimeout(sliderSaveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setBlur(config.wallpaper.blur);
    setDim(config.wallpaper.dim);
    setIconSize(config.card.icon_size);
    setBorderRadius(config.card.border_radius);
    liveSlidersRef.current = {
      blur: config.wallpaper.blur,
      dim: config.wallpaper.dim,
      iconSize: config.card.icon_size,
      borderRadius: config.card.border_radius,
    };
  }, [
    config.wallpaper.blur,
    config.wallpaper.dim,
    config.card.icon_size,
    config.card.border_radius,
  ]);

  if (!open) return null;

  const commitPatch = (patch: (prev: AppConfig) => AppConfig) => {
    void saveConfig(patch(useAppStore.getState().config));
  };

  const scheduleSliderCommit = () => {
    if (sliderSaveTimerRef.current !== null) {
      window.clearTimeout(sliderSaveTimerRef.current);
    }
    sliderSaveTimerRef.current = window.setTimeout(() => {
      sliderSaveTimerRef.current = null;
      const latest = liveSlidersRef.current;
      commitPatch((prev) => ({
        ...prev,
        wallpaper: { ...prev.wallpaper, blur: latest.blur, dim: latest.dim },
        card: { ...prev.card, icon_size: latest.iconSize, border_radius: latest.borderRadius },
      }));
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

  const handleThemeChange = (mode: ThemeMode) => {
    applyThemeMode(mode);
    commitPatch((prev) => ({ ...prev, theme: mode }));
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

            {/* Recent 8-Day Bing Wallpaper 4x2 Grid */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[12px]" style={{ color: 'var(--fg-text-secondary)' }}>
                <span>最近 8 天 Bing 壁纸</span>
                <span className="fg-mono text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                  {bingWallpapers.length} / 8
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {bingWallpapers.slice(0, 8).map((wp, idx) => {
                  const full = wp.uhd_url || wp.url;
                  const isSelected =
                    config.wallpaper.mode === 'bing' &&
                    (config.wallpaper.bing_auto_rotate ? idx === 0 : activeBingUrl === full || activeBingUrl === wp.url);
                  return (
                    <button
                      key={`${wp.start_date}-${idx}`}
                      type="button"
                      onClick={() =>
                        commitPatch((prev) => ({
                          ...prev,
                          wallpaper: {
                            ...prev.wallpaper,
                            mode: 'bing',
                            bing_auto_rotate: false,
                            selected_id: '',
                            selected_url: full,
                          },
                        }))
                      }
                      className="relative aspect-[16/10] rounded-lg overflow-hidden cursor-pointer transition-all"
                      style={{
                        border: isSelected ? '2px solid var(--fg-primary)' : '1px solid var(--fg-border-subtle)',
                      }}
                      title={`${wp.title}\n${wp.copyright}`}
                    >
                      <img
                        src={wp.url}
                        alt={wp.title}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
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
            </div>

            {/* Custom Local Wallpapers Grid */}
            {localWallpapers.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-[12px]" style={{ color: 'var(--fg-text-secondary)' }}>
                  已上传本地壁纸（{localWallpapers.length}）
                </span>
                <div className="grid grid-cols-4 gap-2">
                  {localWallpapers.map((wp) => {
                    const isSelected =
                      config.wallpaper.mode === 'custom' &&
                      (config.wallpaper.selected_id === wp.id || config.wallpaper.selected_url === wp.url);
                    return (
                      <div
                        key={wp.id}
                        className="group relative aspect-[16/10] rounded-lg overflow-hidden"
                        style={{
                          border: isSelected ? '2px solid var(--fg-primary)' : '1px solid var(--fg-border-subtle)',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            commitPatch((prev) => ({
                              ...prev,
                              wallpaper: {
                                ...prev.wallpaper,
                                mode: 'custom',
                                bing_auto_rotate: false,
                                selected_id: wp.id,
                                selected_url: wp.url,
                              },
                            }))
                          }
                          className="w-full h-full cursor-pointer block"
                          title={wp.original_name}
                        >
                          <img src={wp.url} alt={wp.original_name} className="w-full h-full object-cover" />
                        </button>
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
                onPointerUp={() =>
                  commitPatch((prev) => ({ ...prev, wallpaper: { ...prev.wallpaper, blur } }))
                }
                onKeyUp={() =>
                  commitPatch((prev) => ({ ...prev, wallpaper: { ...prev.wallpaper, blur } }))
                }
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
                onPointerUp={() =>
                  commitPatch((prev) => ({ ...prev, wallpaper: { ...prev.wallpaper, dim } }))
                }
                onKeyUp={() =>
                  commitPatch((prev) => ({ ...prev, wallpaper: { ...prev.wallpaper, dim } }))
                }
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
                onPointerUp={() =>
                  commitPatch((prev) => ({ ...prev, card: { ...prev.card, icon_size: iconSize } }))
                }
                onKeyUp={() =>
                  commitPatch((prev) => ({ ...prev, card: { ...prev.card, icon_size: iconSize } }))
                }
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
                onPointerUp={() =>
                  commitPatch((prev) => ({ ...prev, card: { ...prev.card, border_radius: borderRadius } }))
                }
                onKeyUp={() =>
                  commitPatch((prev) => ({ ...prev, card: { ...prev.card, border_radius: borderRadius } }))
                }
                className="fg-slider"
              />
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
    </div>
  );
}
