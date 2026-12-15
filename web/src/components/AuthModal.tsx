import { type FormEvent, useState } from 'react';
import { Lock, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';

export function AuthModal() {
  const open = useAppStore((s) => s.authModalOpen);
  const setOpen = useAppStore((s) => s.setAuthModalOpen);
  const authStatus = useAppStore((s) => s.authStatus);
  const loginAdmin = useAppStore((s) => s.loginAdmin);

  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setSubmitting(true);
    try {
      const ok = await loginAdmin(password);
      if (ok) setPassword('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fg-scrim fg-animate-fade fixed inset-0 z-50 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        role="dialog"
        aria-modal="true"
        aria-label="管理员鉴权验证"
        className="fg-glass-modal fg-animate-modal w-full max-w-[380px] rounded-2xl p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span
              className="w-8 h-8 rounded-lg flex items-center justify-center"
              style={{ backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }}
            >
              <Lock className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-[16px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
                管理员鉴权解锁
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                {authStatus.private_mode
                  ? '站点已开启私密模式，请先输入 ADMIN_PASSWORD 登录'
                  : '输入服务端配置的 ADMIN_PASSWORD'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer"
            style={{ color: 'var(--fg-text-secondary)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="请输入管理员密码..."
          autoFocus
          className="w-full h-10 px-3.5 rounded-xl text-[13px] outline-none"
          style={{
            backgroundColor: 'var(--fg-glass-nested-bg)',
            border: '1px solid var(--fg-border-subtle)',
            color: 'var(--fg-text-strong)',
          }}
        />

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="fg-glass-nested px-4 py-2 rounded-lg text-[13px] cursor-pointer"
            style={{ color: 'var(--fg-text-secondary)' }}
          >
            取消
          </button>
          <button
            type="submit"
            disabled={submitting || !password}
            className="px-4 py-2 rounded-lg text-[13px] font-medium cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--fg-primary-tint)',
              border: '1px solid var(--fg-border-focus)',
              color: 'var(--fg-text-strong)',
            }}
          >
            {submitting ? '验证中...' : '解锁权限'}
          </button>
        </div>
      </form>
    </div>
  );
}
