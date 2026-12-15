import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface BookmarkTitleLabelProps {
  title: string;
  /** True while the parent tile or label itself is hovered/focused */
  active: boolean;
  /** Suppresses tooltip cleanly during drag-and-drop */
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
}

/**
 * Renders a single-line truncated bookmark/folder label and displays a frosted glassmorphism
 * full-name tooltip via Portal whenever the text is actually clipped with an ellipsis (`...`).
 */
export function BookmarkTitleLabel({
  title,
  active,
  disabled = false,
  className = '',
  style,
}: BookmarkTitleLabelProps) {
  const spanRef = useRef<HTMLSpanElement>(null);
  const [tooltipPos, setTooltipPos] = useState<{
    x: number;
    y: number;
    placement: 'bottom' | 'top';
  } | null>(null);

  useEffect(() => {
    if (!active || disabled) {
      setTooltipPos(null);
      return;
    }

    const measure = () => {
      const el = spanRef.current;
      if (!el) return;
      // Only show the floating full-name pill when the label is actually truncated with "..."
      if (el.scrollWidth <= el.clientWidth + 1) {
        setTooltipPos(null);
        return;
      }
      const rect = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 12;
      const centerX = Math.min(Math.max(rect.left + rect.width / 2, margin + 80), vw - margin - 80);
      const nearBottom = rect.bottom + 48 > vh;
      setTooltipPos({
        x: centerX,
        y: nearBottom ? rect.top - 8 : rect.bottom + 8,
        placement: nearBottom ? 'top' : 'bottom',
      });
    };

    measure();
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
    };
  }, [active, disabled, title]);

  return (
    <>
      <span ref={spanRef} className={className} style={style}>
        {title}
      </span>

      {tooltipPos && typeof document !== 'undefined'
        ? createPortal(
            <div
              role="tooltip"
              className="pointer-events-none fixed z-[80] max-w-[260px] px-2.5 py-1 rounded-xl text-[12px] font-medium leading-snug text-center break-words fg-animate-fade"
              style={{
                left: `${tooltipPos.x}px`,
                top: `${tooltipPos.y}px`,
                transform:
                  tooltipPos.placement === 'top'
                    ? 'translate(-50%, -100%)'
                    : 'translate(-50%, 0)',
                backgroundColor: 'var(--fg-glass-modal-bg)',
                backdropFilter: 'blur(20px) saturate(160%)',
                WebkitBackdropFilter: 'blur(20px) saturate(160%)',
                border: '1px solid var(--fg-border-hover)',
                color: 'var(--fg-text-strong)',
                boxShadow: 'var(--fg-shadow-modal)',
              }}
            >
              {title}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
