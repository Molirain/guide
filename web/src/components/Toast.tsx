import { useAppStore } from '@/store/useAppStore';

export function Toast() {
  const toast = useAppStore((s) => s.toast);
  if (!toast) return null;

  const dotColor =
    toast.tone === 'error'
      ? 'var(--fg-error)'
      : toast.tone === 'success'
        ? 'var(--fg-status-online)'
        : 'var(--fg-primary)';

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 pointer-events-none">
      <div
        role="status"
        className="fg-glass-modal fg-animate-modal rounded-full px-4 py-2 flex items-center gap-2 text-[13px]"
        style={{ color: 'var(--fg-text-strong)' }}
      >
        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: dotColor }} />
        <span>{toast.text}</span>
      </div>
    </div>
  );
}
