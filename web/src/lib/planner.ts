import type { Plan, PlanCategory, PlanPriority } from '@/types';

export interface PriorityMeta {
  value: PlanPriority;
  label: string;
  shortLabel: string;
  rank: number;
  color: string;
  tint: string;
  barColor: string;
}

export const PLAN_PRIORITY_ORDER: PlanPriority[] = ['urgent', 'high', 'medium', 'low'];

export const PLAN_PRIORITY_META: Record<PlanPriority, PriorityMeta> = {
  urgent: {
    value: 'urgent',
    label: '紧急',
    shortLabel: '急',
    rank: 0,
    color: 'var(--fg-error)',
    tint: 'var(--fg-error-container)',
    barColor: 'var(--fg-error)',
  },
  high: {
    value: 'high',
    label: '高',
    shortLabel: '高',
    rank: 1,
    color: 'var(--fg-tertiary)',
    tint: 'var(--fg-tertiary-tint)',
    barColor: 'var(--fg-tertiary)',
  },
  medium: {
    value: 'medium',
    label: '中',
    shortLabel: '中',
    rank: 2,
    color: 'var(--fg-primary)',
    tint: 'var(--fg-primary-tint)',
    barColor: 'var(--fg-primary-container)',
  },
  low: {
    value: 'low',
    label: '低',
    shortLabel: '低',
    rank: 3,
    color: 'var(--fg-text-muted)',
    tint: 'var(--fg-glass-nested-bg)',
    barColor: 'var(--fg-border-hover)',
  },
};

export interface CategoryMeta {
  value: PlanCategory;
  label: string;
}

export const PLAN_CATEGORY_ORDER: PlanCategory[] = ['exam', 'homework', 'task', 'event'];

export const PLAN_CATEGORY_META: Record<PlanCategory, CategoryMeta> = {
  exam: { value: 'exam', label: '考试' },
  homework: { value: 'homework', label: '作业' },
  task: { value: 'task', label: '任务' },
  event: { value: 'event', label: '日程' },
};

/**
 * Formats a Date offset by `daysOffset` in local timezone as YYYY-MM-DD.
 */
export function formatLocalDateOffset(daysOffset: number, base = new Date()): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + daysOffset);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Parses a plan's local due timestamp in epoch milliseconds.
 * - No due_date => Infinity (always sorts after dated items within the same priority).
 * - Date-only => end of that local day (23:59:59.999) so timed events on the same day sort earlier.
 */
export function getPlanDueTimestamp(plan: Pick<Plan, 'due_date' | 'due_time'>): number {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec((plan.due_date || '').trim());
  if (!dateMatch) return Number.POSITIVE_INFINITY;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]) - 1;
  const day = Number(dateMatch[3]);

  const timeMatch = /^(\d{2}):(\d{2})$/.exec((plan.due_time || '').trim());
  if (timeMatch) {
    return new Date(year, month, day, Number(timeMatch[1]), Number(timeMatch[2]), 0, 0).getTime();
  }
  return new Date(year, month, day, 23, 59, 59, 999).getTime();
}

/**
 * Deterministic comparator for pending plans:
 * 1. Higher priority first (urgent > high > medium > low)
 * 2. Shorter remaining time first (overdue -> earlier date/time -> no due date)
 * 3. Earlier creation timestamp as stable tie-breaker
 */
export function comparePendingPlans(a: Plan, b: Plan): number {
  const rankA = PLAN_PRIORITY_META[a.priority]?.rank ?? 2;
  const rankB = PLAN_PRIORITY_META[b.priority]?.rank ?? 2;
  if (rankA !== rankB) return rankA - rankB;

  const dueA = getPlanDueTimestamp(a);
  const dueB = getPlanDueTimestamp(b);
  if (dueA !== dueB) return dueA - dueB;

  return (a.created_at || 0) - (b.created_at || 0);
}

/**
 * Comparator for completed plans (most recently completed first).
 */
export function compareCompletedPlans(a: Plan, b: Plan): number {
  return (b.completed_at || b.updated_at || 0) - (a.completed_at || a.updated_at || 0);
}

export type CountdownTone = 'overdue' | 'soon' | 'upcoming' | 'distant' | 'none';

export interface PlanCountdownDisplay {
  badgeText: string;
  detailText: string;
  shortDate: string;
  tone: CountdownTone;
}

/**
 * Computes human-readable remaining/overdue countdown labels and semantic urgency tone.
 */
export function formatPlanCountdown(
  plan: Pick<Plan, 'due_date' | 'due_time' | 'completed'>,
  nowMs = Date.now(),
): PlanCountdownDisplay {
  const dateStr = (plan.due_date || '').trim();
  const timeStr = (plan.due_time || '').trim();
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!dateMatch) {
    return { badgeText: '', detailText: '无截止日期', shortDate: '', tone: 'none' };
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const now = new Date(nowMs);
  const sameYear = year === now.getFullYear();
  const datePart = sameYear
    ? `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    : `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const shortDate = timeStr ? `${datePart} ${timeStr}` : datePart;

  if (plan.completed) {
    return { badgeText: '', detailText: `截止于 ${shortDate}`, shortDate, tone: 'none' };
  }

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dueStart = new Date(year, month - 1, day).getTime();
  const calDays = Math.round((dueStart - todayStart) / 86_400_000);
  const targetMs = getPlanDueTimestamp(plan);

  if (timeStr) {
    const diffMs = targetMs - nowMs;
    if (diffMs < 0) {
      const overMs = -diffMs;
      if (overMs < 3_600_000) {
        const mins = Math.max(1, Math.floor(overMs / 60_000));
        return { badgeText: `逾 ${mins}m`, detailText: `已逾期 ${mins} 分钟`, shortDate, tone: 'overdue' };
      }
      if (overMs < 86_400_000) {
        const hrs = Math.floor(overMs / 3_600_000);
        return { badgeText: `逾 ${hrs}h`, detailText: `已逾期 ${hrs} 小时`, shortDate, tone: 'overdue' };
      }
      const days = Math.max(1, Math.floor(overMs / 86_400_000));
      return { badgeText: `逾 ${days}天`, detailText: `已逾期 ${days} 天`, shortDate, tone: 'overdue' };
    }
    if (diffMs < 3_600_000) {
      const mins = Math.max(1, Math.ceil(diffMs / 60_000));
      return { badgeText: `剩 ${mins}m`, detailText: `剩余 ${mins} 分钟`, shortDate, tone: 'soon' };
    }
    if (diffMs < 86_400_000) {
      const hrs = Math.ceil(diffMs / 3_600_000);
      return { badgeText: `剩 ${hrs}h`, detailText: `剩余约 ${hrs} 小时`, shortDate, tone: 'soon' };
    }
    const tone: CountdownTone = calDays <= 3 ? 'soon' : calDays <= 14 ? 'upcoming' : 'distant';
    return { badgeText: `剩 ${calDays}天`, detailText: `剩余 ${calDays} 天（${shortDate}）`, shortDate, tone };
  }

  // Date-only event
  if (calDays < 0) {
    const overDays = Math.abs(calDays);
    return { badgeText: `逾 ${overDays}天`, detailText: `已逾期 ${overDays} 天`, shortDate, tone: 'overdue' };
  }
  if (calDays === 0) {
    return { badgeText: '今天', detailText: '今天截止', shortDate, tone: 'soon' };
  }
  const tone: CountdownTone = calDays <= 3 ? 'soon' : calDays <= 14 ? 'upcoming' : 'distant';
  return { badgeText: `剩 ${calDays}天`, detailText: `剩余 ${calDays} 天`, shortDate, tone };
}

export function countdownToneStyle(tone: CountdownTone): { color: string; backgroundColor: string } {
  switch (tone) {
    case 'overdue':
      return { color: 'var(--fg-error)', backgroundColor: 'var(--fg-error-container)' };
    case 'soon':
      return { color: 'var(--fg-tertiary)', backgroundColor: 'var(--fg-tertiary-tint)' };
    case 'upcoming':
      return { color: 'var(--fg-primary)', backgroundColor: 'var(--fg-primary-tint)' };
    case 'distant':
      return { color: 'var(--fg-text-secondary)', backgroundColor: 'var(--fg-glass-nested-bg)' };
    default:
      return { color: 'var(--fg-text-muted)', backgroundColor: 'transparent' };
  }
}
