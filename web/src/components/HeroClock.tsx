import { useEffect, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { formatDateZh } from '@/lib/format';

export function HeroClock() {
  const { show_clock, clock_24h, show_seconds } = useAppStore((s) => s.config.widgets);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  if (!show_clock) return null;

  let hours = now.getHours();
  let suffix = '';
  if (!clock_24h) {
    suffix = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
  }

  const hh = String(hours).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');

  return (
    <div className="text-center select-none mb-5">
      <div className="inline-flex items-baseline gap-2">
        <time
          className="fg-mono text-[60px] sm:text-[68px] leading-[1.08] font-light tracking-[-0.025em]"
          style={{
            color: 'var(--fg-hero-text)',
            textShadow: 'var(--fg-text-shadow-clock)',
          }}
        >
          {hh}:{mm}
          {show_seconds ? `:${ss}` : ''}
        </time>
        {suffix && (
          <span
            className="fg-mono text-[16px] font-medium opacity-80"
            style={{
              color: 'var(--fg-hero-text)',
              textShadow: 'var(--fg-text-shadow-label)',
            }}
          >
            {suffix}
          </span>
        )}
      </div>
      <p
        className="text-[14px] tracking-wide mt-1.5"
        style={{
          color: 'var(--fg-hero-subtext)',
          textShadow: 'var(--fg-text-shadow-label)',
        }}
      >
        {formatDateZh(now)}
      </p>
    </div>
  );
}
