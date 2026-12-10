import type { AppConfig, ThemeMode } from '@/types';

let currentThemeMode: ThemeMode = 'system';
let mediaListenerAttached = false;

export function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'light') return 'light';
  if (mode === 'dark') return 'dark';
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

export function applyThemeMode(mode: ThemeMode): void {
  currentThemeMode = mode;
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', resolveTheme(mode));
}

export function setLiveCSSVar(name: string, value: string): void {
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty(name, value);
}

export function applyAppearanceConfig(cfg: AppConfig): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (cfg.site_title && cfg.site_title.trim()) {
    document.title = cfg.site_title.trim();
  }
  applyThemeMode(cfg.theme);
  root.style.setProperty('--fg-wallpaper-blur', `${cfg.wallpaper.blur}px`);
  root.style.setProperty('--fg-wallpaper-dim', String(Math.max(0, Math.min(80, cfg.wallpaper.dim)) / 100));
  root.style.setProperty('--fg-icon-size', `${cfg.card.icon_size}px`);
  root.style.setProperty('--fg-card-radius', `${cfg.card.border_radius}px`);
  root.style.setProperty('--fg-show-site-name', cfg.card.show_site_name ? 'block' : 'none');
  root.style.setProperty('--fg-grid-cols', String(cfg.card.columns || 6));
  const widthPct = Math.max(50, Math.min(100, cfg.card.grid_max_width_pct || 94));
  root.style.setProperty('--fg-grid-max-width', `${widthPct}vw`);
  root.style.setProperty('--fg-grid-gap-x', `${cfg.card.gap_x ?? 28}px`);
  root.style.setProperty('--fg-grid-gap-y', `${cfg.card.gap_y ?? 26}px`);
}

export function attachSystemThemeListener(): () => void {
  if (typeof window === 'undefined' || !window.matchMedia || mediaListenerAttached) {
    return () => {};
  }
  mediaListenerAttached = true;
  const mq = window.matchMedia('(prefers-color-scheme: light)');
  const onChange = () => {
    if (currentThemeMode === 'system') {
      document.documentElement.setAttribute('data-theme', mq.matches ? 'light' : 'dark');
    }
  };
  mq.addEventListener('change', onChange);
  return () => {
    mediaListenerAttached = false;
    mq.removeEventListener('change', onChange);
  };
}
