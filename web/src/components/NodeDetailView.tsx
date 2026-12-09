import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownUp,
  ArrowLeft,
  Check,
  Copy,
  Cpu,
  Gauge,
  HardDrive,
  Pencil,
  RefreshCw,
} from 'lucide-react';
import { api } from '@/lib/api';
import { formatBytes, formatLastSeenAgo, formatSpeedFull, formatUptime } from '@/lib/format';
import { OSIcon } from '@/lib/osIcon';
import { RegionFlag, formatRegionDisplay } from '@/lib/regionFlag';
import type {
  MetricBucket,
  MetricsRange,
  NodeMetricsResponse,
  NodeTelemetry,
  UptimeBucket,
  UptimeRange,
} from '@/types';

function formatSlotTime(ts: number, endTs: number, range: UptimeRange): string {
  const start = new Date(ts * 1000);
  const end = new Date(endTs * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (range === '24h') {
    return `${pad(start.getMonth() + 1)}/${pad(start.getDate())} ${pad(start.getHours())}:00 - ${pad(end.getHours())}:00`;
  }
  if (range === '7d') {
    return `${pad(start.getMonth() + 1)}/${pad(start.getDate())} ${pad(start.getHours())}:00 - ${pad(end.getHours())}:00`;
  }
  if (range === '30d') {
    return `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
  }
  return `${pad(start.getMonth() + 1)}/${pad(start.getDate())} ~ ${pad(end.getMonth() + 1)}/${pad(end.getDate())}`;
}

function formatAxisTime(ts: number, range: MetricsRange): string {
  const d = new Date(ts * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (range === 'realtime') {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  if (range === '1h' || range === '24h') {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  if (range === '7d' || range === '30d') {
    return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:00`;
  }
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
}

export function uptimeBarColor(pct: number): string {
  if (pct < 0) return 'var(--fg-track-bg)';
  if (pct >= 99) return 'var(--fg-status-online)';
  if (pct >= 50) return 'var(--fg-tertiary)';
  return 'var(--fg-error)';
}

/**
 * Compact AI-Status-Page style red/amber/green vertical bar strip with hover tooltip.
 * Reusable on both summary NodeCards (24h compact) and NodeDetailView (24h / 7d / 30d / 1y).
 */
export function UptimeStatusBar({
  buckets,
  overallPct,
  range,
  compact = false,
}: {
  buckets: UptimeBucket[];
  overallPct: number;
  range: UptimeRange;
  compact?: boolean;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const hovered = hoveredIdx !== null ? buckets[hoveredIdx] || null : null;

  const rangeLabel =
    range === '24h' ? '近 24 小时' : range === '7d' ? '近 7 天' : range === '30d' ? '近 30 天' : '近 1 年';

  return (
    <div className="space-y-1.5 relative">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span style={{ color: 'var(--fg-text-muted)' }}>
          {hovered ? (
            <span className="fg-mono" style={{ color: 'var(--fg-text-primary)' }}>
              {formatSlotTime(hovered.ts, hovered.end_ts, range)} ·{' '}
              {hovered.online_pct < 0
                ? '无记录'
                : `在线 ${hovered.online_pct.toFixed(1)}%${hovered.avg_latency_ms > 0 ? ` · ${Math.round(hovered.avg_latency_ms)}ms` : ''}`}
            </span>
          ) : (
            <span>在线状态（{rangeLabel}）</span>
          )}
        </span>
        <span
          className="fg-mono font-medium shrink-0"
          style={{
            color:
              overallPct < 0
                ? 'var(--fg-text-muted)'
                : overallPct >= 99
                  ? 'var(--fg-status-online)'
                  : overallPct >= 90
                    ? 'var(--fg-tertiary)'
                    : 'var(--fg-error)',
          }}
        >
          {overallPct < 0 ? '待采样' : `${overallPct.toFixed(overallPct >= 99.95 ? 1 : 2)}%`}
        </span>
      </div>

      <div
        className={`flex items-stretch ${compact ? 'gap-[2px] h-4' : 'gap-[3px] h-7'}`}
        onMouseLeave={() => setHoveredIdx(null)}
      >
        {buckets.map((b, idx) => {
          const active = hoveredIdx === idx;
          return (
            <div
              key={`${b.ts}-${idx}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              className="flex-1 rounded-[2px] transition-all duration-100 cursor-crosshair"
              style={{
                backgroundColor: uptimeBarColor(b.online_pct),
                opacity: b.online_pct < 0 ? 0.45 : active ? 1 : 0.88,
                transform: active ? 'scaleY(1.16)' : undefined,
              }}
            />
          );
        })}
      </div>

      {!compact && (
        <div className="flex items-center justify-between text-[10px] fg-mono" style={{ color: 'var(--fg-text-muted)' }}>
          <span>{range === '24h' ? '24 小时前' : range === '7d' ? '7 天前' : range === '30d' ? '30 天前' : '1 年前'}</span>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <i className="inline-block w-2 h-2 rounded-[1px]" style={{ backgroundColor: 'var(--fg-status-online)' }} />
              正常 ≥99%
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block w-2 h-2 rounded-[1px]" style={{ backgroundColor: 'var(--fg-tertiary)' }} />
              波动
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="inline-block w-2 h-2 rounded-[1px]" style={{ backgroundColor: 'var(--fg-error)' }} />
              离线
            </span>
          </div>
          <span>现在</span>
        </div>
      )}
    </div>
  );
}

interface ChartSeriesDef {
  label: string;
  color: string;
  values: number[];
  formatValue: (v: number) => string;
  dashed?: boolean;
}

function InteractiveLineChart({
  title,
  icon,
  range,
  timestamps,
  series,
  fixedMax,
  unitSuffix = '',
}: {
  title: string;
  icon: React.ReactNode;
  range: MetricsRange;
  timestamps: number[];
  series: ChartSeriesDef[];
  fixedMax?: number;
  unitSuffix?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const width = 640;
  const height = 136;
  const padTop = 10;
  const padBottom = 10;
  const plotH = height - padTop - padBottom;

  const count = timestamps.length;

  const maxVal = useMemo(() => {
    if (fixedMax !== undefined) return fixedMax;
    let m = 0;
    for (const s of series) {
      for (const v of s.values) {
        if (v > m) m = v;
      }
    }
    return m <= 0 ? 1 : m * 1.15;
  }, [series, fixedMax]);

  const toX = (idx: number) => (count <= 1 ? width / 2 : (idx / (count - 1)) * width);
  const toY = (val: number) => {
    const ratio = Math.max(0, Math.min(1, val / Math.max(0.0001, maxVal)));
    return padTop + plotH * (1 - ratio);
  };

  const activeIdx = hoverIdx !== null && hoverIdx < count ? hoverIdx : count > 0 ? count - 1 : null;

  return (
    <div className="fg-glass-nested rounded-2xl p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[13px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
          {icon}
          <span>{title}</span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] fg-mono">
          {series.map((s) => {
            const val = activeIdx !== null ? s.values[activeIdx] ?? 0 : 0;
            return (
              <span key={s.label} className="inline-flex items-center gap-1.5" style={{ color: 'var(--fg-text-secondary)' }}>
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                <span>{s.label}</span>
                <strong style={{ color: 'var(--fg-text-strong)' }}>
                  {count > 0 ? s.formatValue(val) : '--'}
                </strong>
              </span>
            );
          })}
          {activeIdx !== null && timestamps[activeIdx] && (
            <span style={{ color: 'var(--fg-text-muted)' }}>
              {formatAxisTime(timestamps[activeIdx], range)}
            </span>
          )}
        </div>
      </div>

      {count === 0 ? (
        <div
          className="h-[136px] rounded-xl flex items-center justify-center text-[12px]"
          style={{ backgroundColor: 'var(--fg-track-bg)', color: 'var(--fg-text-muted)' }}
        >
          该时间段暂无采样记录（探针每分钟自动落盘归档）
        </div>
      ) : (
        <div className="relative">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="w-full h-[136px] rounded-lg overflow-visible cursor-crosshair select-none"
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width <= 0 || count <= 1) {
                setHoverIdx(0);
                return;
              }
              const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              setHoverIdx(Math.round(frac * (count - 1)));
            }}
            onMouseLeave={() => setHoverIdx(null)}
          >
            {/* Subtle horizontal reference gridlines */}
            {[0, 0.5, 1].map((frac) => {
              const y = padTop + plotH * frac;
              return (
                <line
                  key={frac}
                  x1={0}
                  x2={width}
                  y1={y}
                  y2={y}
                  stroke="var(--fg-divider)"
                  strokeWidth="1"
                  strokeDasharray={frac === 0.5 ? '3 4' : undefined}
                />
              );
            })}

            {/* Area & line paths */}
            {series.map((s) => {
              const pts = s.values.map((v, i) => `${toX(i).toFixed(1)},${toY(v).toFixed(1)}`).join(' ');
              const area = `${toX(0).toFixed(1)},${(padTop + plotH).toFixed(1)} ${pts} ${toX(count - 1).toFixed(1)},${(padTop + plotH).toFixed(1)}`;
              return (
                <g key={s.label}>
                  {!s.dashed && <polygon points={area} fill={s.color} fillOpacity={0.11} />}
                  <polyline
                    fill="none"
                    stroke={s.color}
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={s.dashed ? '4 4' : undefined}
                    points={pts}
                  />
                </g>
              );
            })}

            {/* Hover crosshair & dots */}
            {hoverIdx !== null && hoverIdx < count && (
              <g>
                <line
                  x1={toX(hoverIdx)}
                  x2={toX(hoverIdx)}
                  y1={padTop}
                  y2={padTop + plotH}
                  stroke="var(--fg-border-hover)"
                  strokeWidth="1"
                  strokeDasharray="2 3"
                />
                {series.map((s) => (
                  <circle
                    key={s.label}
                    cx={toX(hoverIdx)}
                    cy={toY(s.values[hoverIdx] ?? 0)}
                    r="3.6"
                    fill={s.color}
                    stroke="var(--fg-bg)"
                    strokeWidth="1.5"
                  />
                ))}
              </g>
            )}
          </svg>

          {/* Subtle Y-axis peak + X-axis endpoints */}
          <div className="flex items-center justify-between text-[10px] fg-mono mt-1" style={{ color: 'var(--fg-text-muted)' }}>
            <span>{formatAxisTime(timestamps[0], range)}</span>
            <span>
              峰值参考：{series[0]?.formatValue(fixedMax !== undefined ? fixedMax : maxVal / 1.15)}
              {unitSuffix}
            </span>
            <span>{formatAxisTime(timestamps[count - 1], range)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

interface NodeDetailViewProps {
  node: NodeTelemetry;
  onBack: () => void;
  onEdit?: () => void;
  deploySnippet?: string;
}

export function NodeDetailView({ node, onBack, onEdit, deploySnippet }: NodeDetailViewProps) {
  const [range, setRange] = useState<MetricsRange>('24h');
  const [uptimeRange, setUptimeRange] = useState<UptimeRange>('24h');
  const [metrics, setMetrics] = useState<NodeMetricsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const fetchMetrics = async (r: MetricsRange, ur: UptimeRange) => {
    setLoading(true);
    try {
      const res = await api.getNodeMetrics(node.id, r, ur);
      setMetrics(res);
    } catch {
      // Keep last metrics silently if transient error
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchMetrics(range, uptimeRange);
  }, [node.id, range, uptimeRange]);

  // Live refresh in realtime mode whenever live WebSocket history advances
  const liveSeries: MetricBucket[] = useMemo(() => {
    if (range !== 'realtime') return metrics?.series || [];
    return node.history.map((h) => ({
      ts: h.timestamp,
      cpu_avg: h.cpu_usage,
      cpu_max: h.cpu_usage,
      mem_avg: h.mem_percent,
      disk_pct:
        node.latest && node.latest.disk_total > 0
          ? Number(((node.latest.disk_used / node.latest.disk_total) * 100).toFixed(1))
          : 0,
      net_in_avg: h.net_in_speed,
      net_out_avg: h.net_out_speed,
      net_in_max: h.net_in_speed,
      net_out_max: h.net_out_speed,
      traffic_in_bytes: 0,
      traffic_out_bytes: 0,
      latency_avg: h.latency_ms,
      online_ticks: 1,
      expected_ticks: 1,
    }));
  }, [range, metrics?.series, node.history, node.latest]);

  const timestamps = useMemo(() => liveSeries.map((p) => p.ts), [liveSeries]);
  const offline = node.status !== 'online';
  const latest = node.latest;
  const regionLabel = formatRegionDisplay(node.region);

  const peakBandwidth = useMemo(() => {
    let maxIn = 0;
    let maxOut = 0;
    for (const p of liveSeries) {
      if (Math.max(p.net_in_max, p.net_in_avg) > maxIn) maxIn = Math.max(p.net_in_max, p.net_in_avg);
      if (Math.max(p.net_out_max, p.net_out_avg) > maxOut) maxOut = Math.max(p.net_out_max, p.net_out_avg);
    }
    return { maxIn, maxOut };
  }, [liveSeries]);

  const handleCopyCmd = async () => {
    if (!deploySnippet) return;
    try {
      await navigator.clipboard.writeText(deploySnippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Detail Navigation + Node Identity */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="fg-glass-nested px-3 py-1.5 rounded-full text-[12px] font-medium flex items-center gap-1.5 cursor-pointer hover:opacity-95 active:scale-95"
            style={{ color: 'var(--fg-text-primary)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>返回节点列表</span>
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: offline ? 'var(--fg-text-muted)' : 'var(--fg-status-online)' }}
            />
            <h3 className="text-[16px] font-semibold truncate" style={{ color: 'var(--fg-text-strong)' }}>
              {node.name}
            </h3>
            {node.group_name && (
              <span
                className="px-2 py-0.5 rounded-full text-[11px]"
                style={{ backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }}
              >
                {node.group_name}
              </span>
            )}
            {node.region && (
              <span
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px]"
                style={{ backgroundColor: 'var(--fg-track-bg)', color: 'var(--fg-text-secondary)' }}
              >
                <RegionFlag region={node.region} />
                <span>{regionLabel}</span>
              </span>
            )}
            {node.os && (
              <span
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px]"
                style={{ backgroundColor: 'var(--fg-track-bg)', color: 'var(--fg-text-secondary)' }}
              >
                <OSIcon os={node.os} />
                <span>
                  {node.os}
                  {node.arch ? ` · ${node.arch}` : ''}
                </span>
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {deploySnippet && (
            <button
              type="button"
              onClick={() => void handleCopyCmd()}
              className="fg-glass-nested px-3 py-1.5 rounded-full text-[11px] flex items-center gap-1 cursor-pointer"
              style={{ color: 'var(--fg-text-primary)' }}
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? '已复制命令' : '探针命令'}</span>
            </button>
          )}
          {!node.is_mock && onEdit && (
            <button
              type="button"
              onClick={onEdit}
              className="fg-glass-nested px-3 py-1.5 rounded-full text-[11px] flex items-center gap-1 cursor-pointer"
              style={{ color: 'var(--fg-primary)' }}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>编辑节点</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void fetchMetrics(range, uptimeRange)}
            className="fg-glass-nested w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
            style={{ color: 'var(--fg-text-secondary)' }}
            title="刷新历史指标"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 4 Summary Glass Cards: Total Traffic, Month Traffic, Today Traffic, Specs & Status */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="fg-glass-nested rounded-2xl p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
            <span>总累计流量（近 1 年）</span>
            <ArrowDownUp className="w-3.5 h-3.5" style={{ color: 'var(--fg-primary)' }} />
          </div>
          <div className="fg-mono text-[13px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
            ↑ {formatBytes(metrics?.traffic.total_out ?? node.traffic_total_out ?? 0)}
          </div>
          <div className="fg-mono text-[12px]" style={{ color: 'var(--fg-text-secondary)' }}>
            ↓ {formatBytes(metrics?.traffic.total_in ?? node.traffic_total_in ?? 0)}
          </div>
        </div>

        <div className="fg-glass-nested rounded-2xl p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
            <span>本月累计流量</span>
            <Activity className="w-3.5 h-3.5" style={{ color: 'var(--fg-status-online)' }} />
          </div>
          <div className="fg-mono text-[13px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
            ↑ {formatBytes(metrics?.traffic.month_out ?? 0)}
          </div>
          <div className="fg-mono text-[12px]" style={{ color: 'var(--fg-text-secondary)' }}>
            ↓ {formatBytes(metrics?.traffic.month_in ?? 0)}
          </div>
        </div>

        <div className="fg-glass-nested rounded-2xl p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
            <span>今日流量 / 窗口峰值</span>
            <Gauge className="w-3.5 h-3.5" style={{ color: 'var(--fg-tertiary)' }} />
          </div>
          <div className="fg-mono text-[12px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
            ↑ {formatBytes(metrics?.traffic.today_out ?? 0)} · ↓ {formatBytes(metrics?.traffic.today_in ?? 0)}
          </div>
          <div className="fg-mono text-[11px]" style={{ color: 'var(--fg-text-secondary)' }}>
            峰值 ↑{formatSpeedFull(peakBandwidth.maxOut)} / ↓{formatSpeedFull(peakBandwidth.maxIn)}
          </div>
        </div>

        <div className="fg-glass-nested rounded-2xl p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
            <span>运行状态与规格</span>
            <HardDrive className="w-3.5 h-3.5" style={{ color: 'var(--fg-secondary)' }} />
          </div>
          <div className="fg-mono text-[12px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
            {offline ? formatLastSeenAgo(node.last_seen) : `在线 ${formatUptime(latest?.uptime ?? 0)}`}
          </div>
          <div className="fg-mono text-[11px]" style={{ color: 'var(--fg-text-secondary)' }}>
            {latest?.cpu_cores ? `${latest.cpu_cores}C` : '--'} ·{' '}
            {latest?.mem_total ? formatBytes(latest.mem_total) : '--'} ·{' '}
            {offline || !latest ? '延迟 --' : `${Math.round(latest.latency_ms)} ms`}
          </div>
        </div>
      </div>

      {/* Uptime Red/Amber/Green Status Bar Section */}
      <div className="fg-glass-nested rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
            在线可用性状态条
          </span>
          <div
            className="inline-flex items-center p-0.5 rounded-full text-[11px]"
            style={{
              backgroundColor: 'var(--fg-glass-base-bg)',
              border: '1px solid var(--fg-border-subtle)',
            }}
          >
            {(
              [
                ['24h', '24小时'],
                ['7d', '7天'],
                ['30d', '30天'],
                ['1y', '1年'],
              ] as [UptimeRange, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setUptimeRange(k)}
                className="px-2.5 py-0.5 rounded-full font-medium cursor-pointer transition-colors"
                style={
                  uptimeRange === k
                    ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
                    : { color: 'var(--fg-text-secondary)' }
                }
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <UptimeStatusBar
          buckets={metrics?.uptime_buckets || node.uptime_24h || []}
          overallPct={metrics ? metrics.uptime_pct : node.uptime_24h_pct}
          range={uptimeRange}
        />
      </div>

      {/* Historical Charts Range Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
          历史趋势折线图（默认保留 1 年数据）
        </span>
        <div
          className="inline-flex items-center p-0.5 rounded-full text-[11px]"
          style={{
            backgroundColor: 'var(--fg-glass-nested-bg)',
            border: '1px solid var(--fg-border-subtle)',
          }}
        >
          {(
            [
              ['realtime', '实时'],
              ['1h', '1小时'],
              ['24h', '24小时'],
              ['7d', '7天'],
              ['30d', '30天'],
              ['1y', '1年'],
            ] as [MetricsRange, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setRange(k)}
              className="px-2.5 py-1 rounded-full font-medium cursor-pointer transition-colors"
              style={
                range === k
                  ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
                  : { color: 'var(--fg-text-secondary)' }
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 3 Interactive SVG Charts */}
      <div className="space-y-3.5">
        <InteractiveLineChart
          title="网络带宽（上行 / 下行）"
          icon={<ArrowDownUp className="w-4 h-4" style={{ color: 'var(--fg-primary)' }} />}
          range={range}
          timestamps={timestamps}
          series={[
            {
              label: '↓ 下行',
              color: '#62c39d',
              values: liveSeries.map((p) => p.net_in_avg),
              formatValue: (v) => formatSpeedFull(v),
            },
            {
              label: '↑ 上行',
              color: '#a9caee',
              values: liveSeries.map((p) => p.net_out_avg),
              formatValue: (v) => formatSpeedFull(v),
            },
          ]}
        />

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          <InteractiveLineChart
            title="CPU 与内存占用"
            icon={<Cpu className="w-4 h-4" style={{ color: 'var(--fg-primary)' }} />}
            range={range}
            timestamps={timestamps}
            fixedMax={100}
            series={[
              {
                label: 'CPU',
                color: '#a9caee',
                values: liveSeries.map((p) => p.cpu_avg),
                formatValue: (v) => `${v.toFixed(1)}%`,
              },
              {
                label: '内存',
                color: '#edbf82',
                values: liveSeries.map((p) => p.mem_avg),
                formatValue: (v) => `${v.toFixed(1)}%`,
              },
            ]}
          />

          <InteractiveLineChart
            title="网络延迟 (TCP RTT)"
            icon={<Activity className="w-4 h-4" style={{ color: 'var(--fg-tertiary)' }} />}
            range={range}
            timestamps={timestamps}
            series={[
              {
                label: '延迟',
                color: '#edbf82',
                values: liveSeries.map((p) => p.latency_avg),
                formatValue: (v) => `${v.toFixed(1)} ms`,
              },
            ]}
          />
        </div>
      </div>
    </div>
  );
}
