import { useEffect, useMemo, useState } from 'react';
import { Calendar, Check, Clock, Save, Trash2, X } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import {
  PLAN_CATEGORY_META,
  PLAN_CATEGORY_ORDER,
  PLAN_PRIORITY_META,
  PLAN_PRIORITY_ORDER,
  countdownToneStyle,
  formatLocalDateOffset,
  formatPlanCountdown,
} from '@/lib/planner';
import type { PlanCategory, PlanPriority } from '@/types';

function formatUnixTime(unixSec: number): string {
  if (!unixSec) return '--';
  return new Date(unixSec * 1000).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function PlannerDetailModal() {
  const plannerModal = useAppStore((s) => s.plannerModal);
  const closePlannerModal = useAppStore((s) => s.closePlannerModal);
  const createPlan = useAppStore((s) => s.createPlan);
  const updatePlan = useAppStore((s) => s.updatePlan);
  const deletePlan = useAppStore((s) => s.deletePlan);
  const showToast = useAppStore((s) => s.showToast);

  const editing = plannerModal.editingPlan;

  const [title, setTitle] = useState(editing?.title || '');
  const [category, setCategory] = useState<PlanCategory>(editing?.category || plannerModal.defaultCategory || 'task');
  const [priority, setPriority] = useState<PlanPriority>(editing?.priority || 'medium');
  const [dueDate, setDueDate] = useState(editing?.due_date || '');
  const [dueTime, setDueTime] = useState(editing?.due_time || '');
  const [notes, setNotes] = useState(editing?.notes || '');
  const [completed, setCompleted] = useState(editing?.completed || false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setTitle(editing?.title || '');
    setCategory(editing?.category || plannerModal.defaultCategory || 'task');
    setPriority(editing?.priority || 'medium');
    setDueDate(editing?.due_date || '');
    setDueTime(editing?.due_time || '');
    setNotes(editing?.notes || '');
    setCompleted(editing?.completed || false);
  }, [editing?.id, plannerModal.open, plannerModal.defaultCategory]);

  const previewCountdown = useMemo(
    () => formatPlanCountdown({ due_date: dueDate, due_time: dueDate ? dueTime : '', completed }),
    [dueDate, dueTime, completed],
  );

  if (!plannerModal.open) return null;

  const handleSave = async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      showToast('请输入计划事件标题', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        title: trimmedTitle,
        category,
        priority,
        due_date: dueDate,
        due_time: dueDate ? dueTime : '',
        notes: notes.trim(),
        completed,
      };
      if (editing) {
        const updated = await updatePlan(editing.id, payload);
        if (updated) {
          showToast('计划事件已更新', 'success');
          closePlannerModal();
        }
      } else {
        const created = await createPlan(payload);
        if (created) {
          showToast('已添加计划事件', 'success');
          closePlannerModal();
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editing) return;
    const ok = await deletePlan(editing.id);
    if (ok) {
      showToast('已删除计划事件', 'info');
      closePlannerModal();
    }
  };

  const todayStr = formatLocalDateOffset(0);
  const tomorrowStr = formatLocalDateOffset(1);
  const plus3Str = formatLocalDateOffset(3);
  const plus7Str = formatLocalDateOffset(7);

  return (
    <div
      className="fg-scrim fg-animate-fade fixed inset-0 z-50 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closePlannerModal();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={editing ? '编辑计划事件' : '新建计划事件'}
        className="fg-glass-modal fg-animate-modal w-full max-w-[490px] rounded-3xl overflow-hidden flex flex-col"
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            void handleSave();
          }
        }}
      >
        {/* Header */}
        <div
          className="px-6 py-4 flex items-center justify-between gap-3"
          style={{ borderBottom: '1px solid var(--fg-divider)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {editing && (
              <button
                type="button"
                onClick={() => setCompleted((v) => !v)}
                className="w-4 h-4 rounded flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                style={
                  completed
                    ? {
                        backgroundColor: 'var(--fg-primary-container)',
                        border: '1px solid var(--fg-primary-container)',
                        color: 'var(--fg-on-primary)',
                      }
                    : {
                        border: '1px solid var(--fg-border-hover)',
                        backgroundColor: 'transparent',
                      }
                }
                title={completed ? '取消完成' : '标记为已完成'}
              >
                {completed && <Check className="w-3 h-3" strokeWidth={2.5} />}
              </button>
            )}
            <h2 className="text-[16px] font-medium truncate" style={{ color: 'var(--fg-text-strong)' }}>
              {editing ? '计划事件详情' : '新建计划事件'}
            </h2>
            {previewCountdown.badgeText && (
              <span
                className="fg-mono text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0"
                style={countdownToneStyle(previewCountdown.tone)}
              >
                {previewCountdown.badgeText}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {editing && (
              <button
                type="button"
                onClick={() => void handleDelete()}
                className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10"
                style={{ color: 'var(--fg-error)' }}
                title="删除计划"
                aria-label="删除计划事件"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={closePlannerModal}
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10"
              style={{ color: 'var(--fg-text-secondary)' }}
              aria-label="关闭弹窗"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4">
          {/* Title */}
          <div className="space-y-1.5">
            <label className="text-[12px] font-medium" style={{ color: 'var(--fg-text-secondary)' }}>
              事件标题
            </label>
            <input
              type="text"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：高数期末考试 / 计网大作业提交 / 英语六级模拟"
              className="w-full rounded-xl px-3.5 py-2 text-[13.5px] outline-none"
              style={{
                backgroundColor: 'var(--fg-glass-nested-bg)',
                border: '1px solid var(--fg-border-subtle)',
                color: 'var(--fg-text-strong)',
              }}
            />
          </div>

          {/* Category + Priority Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <span className="text-[12px] font-medium block" style={{ color: 'var(--fg-text-secondary)' }}>
                事件类型
              </span>
              <div
                className="grid grid-cols-4 gap-1 p-1 rounded-xl text-[12px]"
                style={{
                  backgroundColor: 'var(--fg-glass-nested-bg)',
                  border: '1px solid var(--fg-border-subtle)',
                }}
              >
                {PLAN_CATEGORY_ORDER.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className="py-1 rounded-lg font-medium cursor-pointer transition-colors"
                    style={
                      category === cat
                        ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
                        : { color: 'var(--fg-text-secondary)' }
                    }
                  >
                    {PLAN_CATEGORY_META[cat].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-[12px] font-medium block" style={{ color: 'var(--fg-text-secondary)' }}>
                优先级（高者置顶）
              </span>
              <div
                className="grid grid-cols-4 gap-1 p-1 rounded-xl text-[12px]"
                style={{
                  backgroundColor: 'var(--fg-glass-nested-bg)',
                  border: '1px solid var(--fg-border-subtle)',
                }}
              >
                {PLAN_PRIORITY_ORDER.map((p) => {
                  const meta = PLAN_PRIORITY_META[p];
                  const active = priority === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPriority(p)}
                      className="py-1 rounded-lg font-medium cursor-pointer transition-colors"
                      style={
                        active
                          ? { backgroundColor: meta.tint, color: meta.color }
                          : { color: 'var(--fg-text-secondary)' }
                      }
                    >
                      {meta.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Due Date & Optional Exact Time */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium" style={{ color: 'var(--fg-text-secondary)' }}>
                截止日期与时刻（可选）
              </span>
              <span className="fg-mono text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                {previewCountdown.detailText}
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
              {(
                [
                  ['无期限', ''],
                  ['今天', todayStr],
                  ['明天', tomorrowStr],
                  ['3天后', plus3Str],
                  ['1周后', plus7Str],
                ] as const
              ).map(([label, val]) => {
                const active = dueDate === val;
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      setDueDate(val);
                      if (!val) setDueTime('');
                    }}
                    className="px-2.5 py-1 rounded-lg cursor-pointer transition-colors"
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--fg-primary-tint)',
                            border: '1px solid var(--fg-border-focus)',
                            color: 'var(--fg-primary)',
                          }
                        : {
                            backgroundColor: 'var(--fg-glass-nested-bg)',
                            border: '1px solid var(--fg-border-subtle)',
                            color: 'var(--fg-text-secondary)',
                          }
                    }
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div
                className="flex items-center gap-2 rounded-xl px-3 py-2"
                style={{
                  backgroundColor: 'var(--fg-glass-nested-bg)',
                  border: '1px solid var(--fg-border-subtle)',
                }}
              >
                <Calendar className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-text-muted)' }} />
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => {
                    const v = e.target.value;
                    setDueDate(v);
                    if (!v) setDueTime('');
                  }}
                  className="flex-1 min-w-0 bg-transparent fg-mono text-[12.5px] outline-none"
                  style={{ color: 'var(--fg-text-strong)' }}
                  aria-label="目标日期"
                />
                {dueDate && (
                  <button
                    type="button"
                    onClick={() => {
                      setDueDate('');
                      setDueTime('');
                    }}
                    className="p-0.5 rounded cursor-pointer hover:bg-white/10"
                    style={{ color: 'var(--fg-text-muted)' }}
                    title="清除日期"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div
                className={`flex items-center gap-2 rounded-xl px-3 py-2 ${!dueDate ? 'opacity-45' : ''}`}
                style={{
                  backgroundColor: 'var(--fg-glass-nested-bg)',
                  border: '1px solid var(--fg-border-subtle)',
                }}
                title={dueDate ? '可选：填写后按小时/分钟精准倒计时与排序' : '请先选择日期'}
              >
                <Clock className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-text-muted)' }} />
                <input
                  type="time"
                  disabled={!dueDate}
                  value={dueTime}
                  onChange={(e) => setDueTime(e.target.value)}
                  className="flex-1 min-w-0 bg-transparent fg-mono text-[12.5px] outline-none disabled:cursor-not-allowed"
                  style={{ color: 'var(--fg-text-strong)' }}
                  aria-label="具体时刻"
                />
                {dueTime && (
                  <button
                    type="button"
                    onClick={() => setDueTime('')}
                    className="p-0.5 rounded cursor-pointer hover:bg-white/10"
                    style={{ color: 'var(--fg-text-muted)' }}
                    title="清除具体时刻（改为按全天计算）"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Notes */}
          <div className="space-y-1.5">
            <label className="text-[12px] font-medium" style={{ color: 'var(--fg-text-secondary)' }}>
              详情备注（选填）
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={4}
              placeholder="考场教室、座位号、作业提交地址、需要带的工具或复习重点..."
              className="w-full rounded-xl p-3 text-[13px] leading-relaxed outline-none resize-y fg-scroll"
              style={{
                backgroundColor: 'var(--fg-glass-nested-bg)',
                border: '1px solid var(--fg-border-subtle)',
                color: 'var(--fg-text-strong)',
              }}
            />
          </div>

          {/* Metadata + Footer Actions */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="fg-mono text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
              {editing ? `创建于 ${formatUnixTime(editing.created_at)}` : 'Ctrl + Enter 快捷保存'}
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={closePlannerModal}
                className="px-3.5 py-1.5 rounded-xl text-[12.5px] cursor-pointer transition-colors hover:bg-white/10"
                style={{ color: 'var(--fg-text-secondary)' }}
              >
                取消
              </button>
              <button
                type="button"
                disabled={saving || !title.trim()}
                onClick={() => void handleSave()}
                className="px-4 py-1.5 rounded-xl text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--fg-primary-tint)',
                  border: '1px solid var(--fg-border-focus)',
                  color: 'var(--fg-primary)',
                }}
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? '保存中...' : editing ? '保存修改' : '添加计划'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
