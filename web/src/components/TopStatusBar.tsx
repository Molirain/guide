import { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Crosshair,
  Eye,
  EyeOff,
  Flag,
  MapPin,
  Plus,
  Search,
  Server,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { daysUntilDate, formatSpeedCompact } from '@/lib/format';
import {
  describeWeatherCode,
  fetchOpenMeteoWeather,
  formatTemp,
  readCachedWeather,
  searchCities,
  type GeoCityResult,
} from '@/lib/weather';
import type { WeatherData } from '@/types';

function WeatherGlyph({ kind }: { kind: ReturnType<typeof describeWeatherCode>['kind'] }) {
  const cls = 'w-4 h-4 shrink-0';
  const style = { color: 'var(--fg-primary)' };
  switch (kind) {
    case 'sun':
      return <Sun className={cls} style={style} />;
    case 'partly':
      return <CloudSun className={cls} style={style} />;
    case 'rain':
      return <CloudRain className={cls} style={style} />;
    case 'snow':
      return <CloudSnow className={cls} style={style} />;
    case 'storm':
      return <CloudLightning className={cls} style={style} />;
    case 'fog':
      return <CloudFog className={cls} style={style} />;
    default:
      return <Cloud className={cls} style={style} />;
  }
}

export function TopStatusBar() {
  const config = useAppStore((s) => s.config);
  const saveConfig = useAppStore((s) => s.saveConfig);
  const countdowns = useAppStore((s) => s.countdowns);
  const telemetry = useAppStore((s) => s.telemetry);
  const zenMode = useAppStore((s) => s.zenMode);
  const toggleZenMode = useAppStore((s) => s.toggleZenMode);
  const setTelemetryModalOpen = useAppStore((s) => s.setTelemetryModalOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const openBookmarkModal = useAppStore((s) => s.openBookmarkModal);
  const showToast = useAppStore((s) => s.showToast);

  // Weather state (Open-Meteo + 30-min cache)
  const [weather, setWeather] = useState<WeatherData | null>(() =>
    readCachedWeather(config.weather.city, config.weather.latitude, config.weather.longitude),
  );
  const [weatherPopoverOpen, setWeatherPopoverOpen] = useState(false);
  const [cityQuery, setCityQuery] = useState('');
  const [cityResults, setCityResults] = useState<GeoCityResult[]>([]);
  const [searchingCity, setSearchingCity] = useState(false);
  const [locating, setLocating] = useState(false);
  const weatherRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!config.weather.enabled) return;
    let active = true;
    fetchOpenMeteoWeather(config.weather.city, config.weather.latitude, config.weather.longitude)
      .then((data) => {
        if (active) setWeather(data);
      })
      .catch(() => {
        // Keep cached weather silently on offline network.
      });
    return () => {
      active = false;
    };
  }, [config.weather.enabled, config.weather.city, config.weather.latitude, config.weather.longitude]);

  useEffect(() => {
    if (!weatherPopoverOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (weatherRef.current && !weatherRef.current.contains(e.target as Node)) {
        setWeatherPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [weatherPopoverOpen]);

  useEffect(() => {
    if (!weatherPopoverOpen || !cityQuery.trim()) {
      setCityResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      setSearchingCity(true);
      try {
        const list = await searchCities(cityQuery);
        setCityResults(list);
      } finally {
        setSearchingCity(false);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [cityQuery, weatherPopoverOpen]);

  const handleSelectCity = async (city: GeoCityResult) => {
    setWeatherPopoverOpen(false);
    setCityQuery('');
    setCityResults([]);
    await saveConfig({
      ...config,
      weather: {
        ...config.weather,
        city: city.name,
        latitude: city.latitude,
        longitude: city.longitude,
      },
    });
    try {
      const fresh = await fetchOpenMeteoWeather(city.name, city.latitude, city.longitude, true);
      setWeather(fresh);
    } catch {
      // ignore
    }
  };

  const handleAutoLocate = () => {
    if (!navigator.geolocation) {
      showToast('当前浏览器不支持地理定位', 'error');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        setLocating(false);
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lon = Number(pos.coords.longitude.toFixed(4));
        await saveConfig({
          ...config,
          weather: {
            ...config.weather,
            city: '当前位置',
            latitude: lat,
            longitude: lon,
          },
        });
        try {
          const fresh = await fetchOpenMeteoWeather('当前位置', lat, lon, true);
          setWeather(fresh);
        } catch {
          // ignore
        }
        setWeatherPopoverOpen(false);
      },
      () => {
        setLocating(false);
        showToast('定位权限被拒绝，请手动搜索城市', 'error');
      },
      { timeout: 8000 },
    );
  };

  const pinnedCountdown = countdowns.find((c) => c.pinned) || countdowns[0] || null;
  const countdownDays = pinnedCountdown ? daysUntilDate(pinnedCountdown.target_date) : null;

  const totalNodes = telemetry?.summary.total_nodes ?? 0;
  const onlineNodes = telemetry?.summary.online_nodes ?? 0;
  const hasNodes = totalNodes > 0;
  const showTelemetryCapsule = config.widgets.show_telemetry;
  const weatherInfo = describeWeatherCode(weather?.weatherCode ?? 1);

  return (
    <header className="w-full max-w-[1360px] mx-auto px-4 sm:px-8 pt-5 relative z-20">
      <nav
        aria-label="顶部状态栏"
        className="fg-glass rounded-full px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3"
      >
        {/* Left Cluster: Brand + Weather + Server Probe Capsule */}
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="inline-flex items-center gap-2 text-[17px] font-semibold tracking-tight mr-1 shrink-0 select-none"
            style={{ color: 'var(--fg-text-strong)' }}
          >
            <img src="/favicon.svg" alt="" width={22} height={22} className="w-[22px] h-[22px] rounded-full shrink-0" />
            <span>FocusGuide</span>
          </span>

          {/* Weather Capsule + Popover */}
          {config.weather.enabled && (
            <div className="relative" ref={weatherRef}>
              <button
                type="button"
                onClick={() => setWeatherPopoverOpen((v) => !v)}
                className="fg-glass fg-glass-interactive rounded-full px-3 py-1.5 flex items-center gap-2 text-[13px] cursor-pointer active:scale-[0.98]"
                style={{ color: 'var(--fg-text-primary)' }}
                title="点击查看高低温或切换城市"
              >
                <WeatherGlyph kind={weatherInfo.kind} />
                <span className="fg-mono font-medium">
                  {weather ? formatTemp(weather.temperature, config.weather.unit) : '--°C'}
                </span>
                <span
                  className="hidden sm:inline truncate max-w-[120px]"
                  style={{ color: 'var(--fg-text-secondary)' }}
                >
                  {config.weather.city} · {weatherInfo.label}
                </span>
                {weather && (
                  <span
                    className="hidden lg:inline fg-mono text-[11px] pl-1"
                    style={{
                      color: 'var(--fg-text-muted)',
                      borderLeft: '1px solid var(--fg-divider)',
                    }}
                  >
                    {formatTemp(weather.tempMin, config.weather.unit).replace(/[CF]/, '')}/
                    {formatTemp(weather.tempMax, config.weather.unit).replace(/[CF]/, '')}
                  </span>
                )}
              </button>

              {weatherPopoverOpen && (
                <div className="fg-glass-modal fg-animate-modal absolute left-0 mt-2.5 w-72 rounded-2xl p-4 z-40">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <div className="text-[14px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
                        {config.weather.city} · {weatherInfo.label}
                      </div>
                      {weather && (
                        <div className="fg-mono text-[12px] mt-0.5" style={{ color: 'var(--fg-text-secondary)' }}>
                          当前 {formatTemp(weather.temperature, config.weather.unit)} · 今日{' '}
                          {formatTemp(weather.tempMin, config.weather.unit)} ~{' '}
                          {formatTemp(weather.tempMax, config.weather.unit)}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setWeatherPopoverOpen(false)}
                      className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer"
                      style={{ color: 'var(--fg-text-muted)' }}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="relative mb-2">
                    <Search
                      className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2"
                      style={{ color: 'var(--fg-text-muted)' }}
                    />
                    <input
                      type="text"
                      value={cityQuery}
                      onChange={(e) => setCityQuery(e.target.value)}
                      placeholder="搜索城市（Open-Meteo）..."
                      className="w-full rounded-lg pl-8 pr-3 py-1.5 text-[13px] outline-none"
                      style={{
                        backgroundColor: 'var(--fg-glass-nested-bg)',
                        border: '1px solid var(--fg-border-subtle)',
                        color: 'var(--fg-text-primary)',
                      }}
                    />
                  </div>

                  {searchingCity && (
                    <div className="text-[12px] py-2 text-center" style={{ color: 'var(--fg-text-muted)' }}>
                      搜索中...
                    </div>
                  )}

                  {cityResults.length > 0 && (
                    <ul className="space-y-1 max-h-40 overflow-y-auto fg-scroll mb-2">
                      {cityResults.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() => void handleSelectCity(c)}
                            className="w-full text-left px-2.5 py-1.5 rounded-lg text-[12px] flex items-center justify-between gap-2 cursor-pointer transition-colors hover:bg-white/10"
                            style={{ color: 'var(--fg-text-primary)' }}
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              <MapPin className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-primary)' }} />
                              <span className="truncate">{c.name}</span>
                            </span>
                            <span className="text-[11px] shrink-0" style={{ color: 'var(--fg-text-muted)' }}>
                              {[c.admin1, c.country].filter(Boolean).join(', ')}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  <button
                    type="button"
                    onClick={handleAutoLocate}
                    disabled={locating}
                    className="w-full py-1.5 px-3 rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    style={{
                      backgroundColor: 'var(--fg-primary-tint)',
                      border: '1px solid var(--fg-border-focus)',
                      color: 'var(--fg-primary)',
                    }}
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    <span>{locating ? '正在定位...' : '使用浏览器定位'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Server Probe Micro-Status Capsule (always accessible when enabled in settings) */}
          {showTelemetryCapsule && (
            <button
              type="button"
              onClick={() => setTelemetryModalOpen(true)}
              className="fg-glass fg-glass-interactive rounded-full px-3 py-1.5 flex items-center gap-2 text-[12px] cursor-pointer active:scale-[0.98] shrink-0"
              style={{ color: 'var(--fg-text-primary)' }}
              title={hasNodes ? '点击展开服务器实时监控面板' : '点击打开服务器监控与节点管理'}
            >
              {hasNodes && telemetry ? (
                <>
                  <span className="relative flex h-2 w-2 shrink-0">
                    {onlineNodes > 0 && (
                      <span
                        className="fg-animate-pulse absolute inset-0 rounded-full"
                        style={{ backgroundColor: 'var(--fg-status-online)' }}
                      />
                    )}
                    <span
                      className="relative inline-flex rounded-full h-2 w-2"
                      style={{
                        backgroundColor: onlineNodes > 0 ? 'var(--fg-status-online)' : 'var(--fg-text-muted)',
                      }}
                    />
                  </span>
                  <span className="fg-mono font-medium">
                    {onlineNodes}/{totalNodes}
                    <span className="hidden sm:inline"> Online</span>
                  </span>
                  <span className="hidden md:inline" style={{ color: 'var(--fg-text-muted)' }}>
                    ·
                  </span>
                  <span className="hidden md:inline fg-mono" style={{ color: 'var(--fg-text-secondary)' }}>
                    ↑{formatSpeedCompact(telemetry.summary.total_net_out_speed)} ↓
                    {formatSpeedCompact(telemetry.summary.total_net_in_speed)}
                  </span>
                </>
              ) : (
                <>
                  <Server className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-primary)' }} />
                  <span className="font-medium">服务器</span>
                  <span className="hidden md:inline" style={{ color: 'var(--fg-text-muted)' }}>
                    · 添加节点
                  </span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Right Cluster: Pinned Countdown + Quick Add + Zen Mode + Settings */}
        <div className="flex items-center gap-2 shrink-0">
          {config.widgets.show_countdown && pinnedCountdown && countdownDays !== null && (
            <button
              type="button"
              onClick={() => openBookmarkModal({ tab: 'countdown' })}
              className="fg-glass fg-glass-interactive rounded-full px-3.5 py-1.5 hidden sm:flex items-center gap-1.5 text-[13px] cursor-pointer active:scale-[0.98]"
              title={`目标日期：${pinnedCountdown.target_date}（点击管理倒计时）`}
            >
              <Flag className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-tertiary)' }} />
              <span className="max-w-[130px] truncate" style={{ color: 'var(--fg-text-secondary)' }}>
                {countdownDays >= 0 ? `距${pinnedCountdown.title}` : pinnedCountdown.title}
              </span>
              {countdownDays > 0 ? (
                <>
                  <span className="fg-mono font-medium" style={{ color: 'var(--fg-primary)' }}>
                    {countdownDays}
                  </span>
                  <span style={{ color: 'var(--fg-text-secondary)' }}>天</span>
                </>
              ) : countdownDays === 0 ? (
                <span className="font-medium" style={{ color: 'var(--fg-tertiary)' }}>
                  就是今天
                </span>
              ) : (
                <span className="fg-mono" style={{ color: 'var(--fg-text-muted)' }}>
                  已过 {Math.abs(countdownDays)} 天
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => openBookmarkModal({ tab: 'bookmark', editingBookmark: null, defaultParentId: null })}
            className="fg-glass fg-glass-interactive w-9 h-9 rounded-full flex items-center justify-center cursor-pointer active:scale-95"
            style={{ color: 'var(--fg-text-secondary)' }}
            title="添加书签或倒计时"
            aria-label="添加书签或倒计时"
          >
            <Plus className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={toggleZenMode}
            className="fg-glass fg-glass-interactive w-9 h-9 rounded-full flex items-center justify-center cursor-pointer active:scale-95"
            style={
              zenMode
                ? {
                    backgroundColor: 'var(--fg-primary-tint)',
                    borderColor: 'var(--fg-border-focus)',
                    color: 'var(--fg-primary)',
                  }
                : { color: 'var(--fg-text-secondary)' }
            }
            title={zenMode ? '退出专注净屏模式 (Z)' : '进入专注净屏模式 (Z)'}
            aria-label="切换专注模式"
          >
            {zenMode ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="fg-glass fg-glass-interactive w-9 h-9 rounded-full flex items-center justify-center cursor-pointer active:scale-95"
            style={{ color: 'var(--fg-text-secondary)' }}
            title="外观与设置"
            aria-label="打开设置"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </nav>
    </header>
  );
}
