import { useState } from 'react';
import type { UptimeBucket, UptimeRange } from '@/types';

function formatSlotTime(ts: number, endTs: number, range: UptimeRange): string {
  const start = new Date(ts * 1000);
  const end = new Date(endTs * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (range === '24h' || range === '7d') {
    return `${pad(start.getMonth() + 1)}/${pad(start.getDate())} ${pad(start.getHours())}:00 - ${pad(end.getHours())}:00`;
  }
  if (range === '30d') {
    return `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
  }
  return `${pad(start.getMonth() + 1)}/${pad(start.getDate())} ~ ${pad(end.getMonth() + 1)}/${pad(end.getDate())}`;
}

export function uptimeBarColor(pct: number): string {
  if (pct < 0) return 'var(--fg-track-bg)';
  if (pct >= 99) return 'var(--fg-status-online)';
  if (pct >= 50) return 'var(--fg-tertiary)';
  return 'var(--fg-error)';
}

/**
 * Compact AI-Status-Page style red/amber/green vertical bar strip with hover tooltip.
 * Kept lightweight in its own module so TelemetryModal cards don't pull in heavy chart code.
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
