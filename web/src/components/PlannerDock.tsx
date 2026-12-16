import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  Calendar,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  FileText,
  Maximize2,
  Minimize2,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import {
  PLAN_CATEGORY_META,
  PLAN_CATEGORY_ORDER,
  PLAN_PRIORITY_META,
  PLAN_PRIORITY_ORDER,
  compareCompletedPlans,
  comparePendingPlans,
  countdownToneStyle,
  formatLocalDateOffset,
  formatPlanCountdown,
} from '@/lib/planner';
import type { Plan, PlanCategory, PlanPriority } from '@/types';

const COLLAPSED_STORAGE_KEY = 'focusguide:planner:collapsed:v1';
const TALL_STORAGE_KEY = 'focusguide:planner:tall:v1';

function loadInitialTall(): boolean {
  try {
    return localStorage.getItem(TALL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function loadInitialCollapsed(): boolean {
  try {
    const saved = localStorage.getItem(COLLAPSED_STORAGE_KEY);
    if (saved === '1') return true;
    if (saved === '0') return false;
  } catch {
    // ignore
  }
  return typeof window !== 'undefined' && window.innerWidth < 1024;
}

interface PriorityMenuState {
  planId: string;
  current: PlanPriority;
  x: number;
  y: number;
}

export function PlannerDock() {
  const config = useAppStore((s) => s.config);
  const plans = useAppStore((s) => s.plans);
  const zenMode = useAppStore((s) => s.zenMode);
  const createPlan = useAppStore((s) => s.createPlan);
  const updatePlan = useAppStore((s) => s.updatePlan);
  const deletePlan = useAppStore((s) => s.deletePlan);
  const clearCompletedPlans = useAppStore((s) => s.clearCompletedPlans);
  const openPlannerModal = useAppStore((s) => s.openPlannerModal);

  const showPlanner = config.widgets.show_planner ?? true;

  const [collapsed, setCollapsed] = useState<boolean>(loadInitialCollapsed);
  const [tallMode, setTallMode] = useState<boolean>(loadInitialTall);
  const [filterCat, setFilterCat] = useState<'all' | PlanCategory>('all');
  const [showCompleted, setShowCompleted] = useState(false);

  // Quick-add composer state
  const [quickTitle, setQuickTitle] = useState('');
  const [quickExpanded, setQuickExpanded] = useState(false);
  const [quickCategory, setQuickCategory] = useState<PlanCategory>('task');
  const [quickPriority, setQuickPriority] = useState<PlanPriority>('medium');
  const [quickDate, setQuickDate] = useState('');
  const [quickTime, setQuickTime] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Inline priority popover (portaled so overflow-y-auto never clips it)
  const [priorityMenu, setPriorityMenu] = useState<PriorityMenuState | null>(null);
  const priorityMenuRef = useRef<HTMLDivElement>(null);

  // Live minute ticker so hour/minute countdowns ("剩 5h" / "剩 20m" / "今天") stay accurate
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') setNowMs(Date.now());
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
    } catch {
      // ignore
    }
  }, [collapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(TALL_STORAGE_KEY, tallMode ? '1' : '0');
    } catch {
      // ignore
    }
  }, [tallMode]);

  // Close priority popover on outside click / scroll / Escape
  useEffect(() => {
    if (!priorityMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (priorityMenuRef.current && !priorityMenuRef.current.contains(e.target as Node)) {
        setPriorityMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setPriorityMenu(null);
      }
    };
    const onResize = () => setPriorityMenu(null);
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [priorityMenu]);

  const { allPending, visiblePending, visibleCompleted } = useMemo(() => {
    const pendingAll = plans.filter((p) => !p.completed).sort(comparePendingPlans);
    const pendingFiltered =
      filterCat === 'all' ? pendingAll : pendingAll.filter((p) => p.category === filterCat);
    const completedFiltered = plans
      .filter((p) => p.completed && (filterCat === 'all' || p.category === filterCat))
      .sort(compareCompletedPlans);
    return {
      allPending: pendingAll,
      visiblePending: pendingFiltered,
      visibleCompleted: completedFiltered,
    };
  }, [plans, filterCat]);

  const topSummaryPlan = allPending[0] || null;
  const topSummaryCountdown = useMemo(
    () => (topSummaryPlan ? formatPlanCountdown(topSummaryPlan, nowMs) : null),
    [topSummaryPlan, nowMs],
  );

  if (!showPlanner) return null;

  const handleFilterChange = (next: 'all' | PlanCategory) => {
    setFilterCat(next);
    if (next !== 'all') {
      setQuickCategory(next);
    }
  };

  const handleQuickSubmit = async () => {
    const title = quickTitle.trim();
    if (!title || submitting) return;
    setSubmitting(true);
    try {
      const created = await createPlan({
        title,
        category: quickCategory,
        priority: quickPriority,
        due_date: quickDate,
        due_time: quickDate ? quickTime : '',
        notes: '',
      });
      if (created) {
        setQuickTitle('');
        setQuickDate('');
        setQuickTime('');
        setQuickPriority('medium');
        setQuickExpanded(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openPriorityMenu = (e: ReactMouseEvent<HTMLButtonElement>, plan: Plan) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 104;
    const menuHeight = 132;
    const x = Math.min(Math.max(8, rect.left), window.innerWidth - menuWidth - 8);
    const showAbove = rect.bottom + menuHeight + 8 > window.innerHeight;
    const y = showAbove ? Math.max(8, rect.top - menuHeight - 6) : rect.bottom + 6;
    setPriorityMenu((prev) =>
      prev?.planId === plan.id ? null : { planId: plan.id, current: plan.priority, x, y },
    );
  };

  const todayStr = formatLocalDateOffset(0);
  const tomorrowStr = formatLocalDateOffset(1);
  const plus3Str = formatLocalDateOffset(3);
  const plus7Str = formatLocalDateOffset(7);

  return (
    <aside
      aria-label="计划与日程面板"
      className={`fixed bottom-5 left-5 sm:left-6 z-20 fg-glass rounded-2xl flex flex-col transition-all duration-240 ${
        zenMode ? 'opacity-0 pointer-events-none translate-y-2 scale-[0.98]' : 'opacity-100 translate-y-0 scale-100'
      }`}
      style={{
        width: collapsed ? 'auto' : '292px',
        maxWidth: 'calc(100vw - 2.5rem)',
        maxHeight: collapsed ? undefined : tallMode ? 'min(78dvh, 680px)' : 'min(50dvh, 456px)',
      }}
    >
      {/* Header / Minimized Pill */}
      <div className="flex items-center justify-between gap-2.5 px-4 py-2.5 shrink-0">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
        >
          <CalendarClock className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-primary)' }} />
          <span
            className="text-[11px] font-medium uppercase tracking-wider shrink-0"
            style={{ color: 'var(--fg-text-secondary)' }}
          >
            计划面板
          </span>
          <span
            className="fg-mono text-[11px] px-1.5 py-0.5 rounded-full shrink-0 leading-none"
            style={{
              backgroundColor: 'var(--fg-primary-tint)',
              color: 'var(--fg-primary)',
            }}
          >
            {allPending.length}
          </span>
          {collapsed && topSummaryPlan && (
            <span
              className="hidden sm:inline-flex items-center gap-1 min-w-0 max-w-[148px] text-[11px]"
              style={{ color: 'var(--fg-text-muted)' }}
            >
              <span className="truncate">{topSummaryPlan.title}</span>
              {topSummaryCountdown?.badgeText && (
                <span
                  className="fg-mono shrink-0 font-medium"
                  style={{ color: countdownToneStyle(topSummaryCountdown.tone).color }}
                >
                  {topSummaryCountdown.badgeText}
                </span>
              )}
            </span>
          )}
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {!collapsed && (
            <>
              <button
                type="button"
                onClick={() => openPlannerModal(null, filterCat === 'all' ? 'task' : filterCat)}
                className="w-6 h-6 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10"
                style={{ color: 'var(--fg-primary)' }}
                title="新建详细计划（支持备注与具体时刻）"
                aria-label="新建计划事件"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setTallMode((v) => !v)}
                className="w-6 h-6 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10"
                style={{ color: tallMode ? 'var(--fg-primary)' : 'var(--fg-text-muted)' }}
                title={tallMode ? '恢复标准高度' : '拉长面板以查看更多事件'}
                aria-label={tallMode ? '恢复计划面板标准高度' : '拉长计划面板高度'}
              >
                {tallMode ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="w-6 h-6 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10"
            style={{ color: 'var(--fg-text-secondary)' }}
            title={collapsed ? '展开计划面板' : '最小化计划面板'}
            aria-label={collapsed ? '展开计划面板' : '最小化计划面板'}
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          {/* Category Filter Tabs */}
          <div className="px-4 pb-2.5 shrink-0">
            <div
              className="grid grid-cols-5 gap-0.5 p-0.5 rounded-lg text-[11px]"
              style={{
                backgroundColor: 'var(--fg-glass-nested-bg)',
                border: '1px solid var(--fg-border-subtle)',
              }}
            >
              <button
                type="button"
                onClick={() => handleFilterChange('all')}
                className="py-1 rounded-md font-medium cursor-pointer transition-colors"
                style={
                  filterCat === 'all'
                    ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
                    : { color: 'var(--fg-text-secondary)' }
                }
              >
                全部
              </button>
              {PLAN_CATEGORY_ORDER.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => handleFilterChange(cat)}
                  className="py-1 rounded-md font-medium cursor-pointer transition-colors"
                  style={
                    filterCat === cat
                      ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
                      : { color: 'var(--fg-text-secondary)' }
                  }
                >
                  {PLAN_CATEGORY_META[cat].label}
                </button>
              ))}
            </div>
          </div>

          <div className="h-px mx-4 shrink-0" style={{ backgroundColor: 'var(--fg-divider)' }} />

          {/* Scrollable Plan Event List */}
          <div
            className="flex-1 min-h-0 overflow-y-auto fg-scroll px-3 py-2.5 space-y-1.5"
            onScroll={() => {
              if (priorityMenu) setPriorityMenu(null);
            }}
          >
            {visiblePending.length === 0 && visibleCompleted.length === 0 && (
              <div className="py-7 px-3 text-center space-y-1.5">
                <p className="text-[12px]" style={{ color: 'var(--fg-text-muted)' }}>
                  {filterCat === 'all' ? '暂无计划事件' : `暂无「${PLAN_CATEGORY_META[filterCat].label}」事件`}
                </p>
                <p className="text-[11px]" style={{ color: 'var(--fg-text-muted)', opacity: 0.78 }}>
                  下方可直接添加考试、作业或截止日程，按优先级与剩余时间自动排序
                </p>
              </div>
            )}

            {visiblePending.map((plan) => {
              const prio = PLAN_PRIORITY_META[plan.priority] || PLAN_PRIORITY_META.medium;
              const cat = PLAN_CATEGORY_META[plan.category] || PLAN_CATEGORY_META.task;
              const countdown = formatPlanCountdown(plan, nowMs);
              const badgeColors = countdownToneStyle(countdown.tone);

              return (
                <div
                  key={plan.id}
                  className="group relative flex items-start gap-2 rounded-xl pl-2.5 pr-2 py-2 transition-colors"
                  style={{
                    backgroundColor: 'var(--fg-glass-nested-bg)',
                    border: '1px solid var(--fg-border-subtle)',
                  }}
                >
                  {/* Priority Accent Hairline Bar */}
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full"
                    style={{ backgroundColor: prio.barColor }}
                  />

                  {/* Checkbox (only clicking this toggles completion) */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void updatePlan(plan.id, { completed: true });
                    }}
                    className="mt-0.5 w-4 h-4 rounded flex items-center justify-center shrink-0 cursor-pointer transition-colors hover:opacity-90"
                    style={{
                      border: '1px solid var(--fg-border-hover)',
                      backgroundColor: 'transparent',
                    }}
                    title="勾选标记已完成"
                    aria-label={`完成 ${plan.title}`}
                  />

                  {/* Main Body: clicks open detail/edit modal */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => openPlannerModal(plan)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openPlannerModal(plan);
                      }
                    }}
                    className="flex-1 min-w-0 cursor-pointer outline-none"
                    title={`${plan.title}${plan.notes ? `\n${plan.notes}` : ''}`}
                  >
                    {/* Line 1: Title + Countdown Badge */}
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        className="text-[12.5px] font-medium leading-[18px] truncate"
                        style={{ color: 'var(--fg-text-strong)' }}
                      >
                        {plan.title}
                      </span>

                      {countdown.badgeText && (
                        <span
                          className="fg-mono text-[10.5px] font-medium px-1.5 py-0.5 rounded-md shrink-0 leading-none"
                          style={badgeColors}
                          title={countdown.detailText}
                        >
                          {countdown.badgeText}
                        </span>
                      )}
                    </div>

                    {/* Line 2: Category + Date/Time + Notes indicator + Quick Priority Pill */}
                    <div className="flex items-center justify-between gap-1.5 mt-1">
                      <div className="flex items-center gap-1.5 min-w-0 text-[10.5px]">
                        <span
                          className="px-1.5 py-0.5 rounded shrink-0 leading-none"
                          style={{
                            backgroundColor: 'var(--fg-surface-high)',
                            color: 'var(--fg-text-secondary)',
                          }}
                        >
                          {cat.label}
                        </span>
                        {countdown.shortDate && (
                          <span
                            className="fg-mono truncate"
                            style={{ color: 'var(--fg-text-muted)' }}
                          >
                            {countdown.shortDate}
                          </span>
                        )}
                        {plan.notes && (
                          <FileText
                            className="w-3 h-3 shrink-0"
                            style={{ color: 'var(--fg-text-muted)' }}
                            aria-label="包含备注"
                          />
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => openPriorityMenu(e, plan)}
                          className="px-1.5 py-0.5 rounded text-[10px] font-medium leading-none cursor-pointer transition-opacity hover:opacity-90"
                          style={{
                            color: prio.color,
                            backgroundColor: prio.tint,
                          }}
                          title="点击快速调整优先级"
                          aria-label={`调整 ${plan.title} 优先级（当前：${prio.label}）`}
                        >
                          {prio.label}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void deletePlan(plan.id);
                          }}
                          className="opacity-0 group-hover:opacity-100 p-0.5 rounded cursor-pointer transition-opacity hover:bg-white/10"
                          style={{ color: 'var(--fg-error)' }}
                          title="删除"
                          aria-label={`删除 ${plan.title}`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Collapsible Completed Section */}
            {visibleCompleted.length > 0 && (
              <div className="pt-1.5">
                <div className="flex items-center justify-between px-1 py-1">
                  <button
                    type="button"
                    onClick={() => setShowCompleted((v) => !v)}
                    className="flex items-center gap-1 text-[11px] cursor-pointer"
                    style={{ color: 'var(--fg-text-muted)' }}
                  >
                    {showCompleted ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    <span>已完成</span>
                    <span className="fg-mono">({visibleCompleted.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void clearCompletedPlans()}
                    className="text-[11px] cursor-pointer transition-opacity hover:opacity-85"
                    style={{ color: 'var(--fg-text-muted)' }}
                    title="清空全部已完成事件"
                  >
                    清空
                  </button>
                </div>

                {showCompleted && (
                  <div className="space-y-1 mt-1">
                    {visibleCompleted.map((plan) => {
                      const countdown = formatPlanCountdown(plan, nowMs);
                      return (
                        <div
                          key={plan.id}
                          className="group flex items-center gap-2 rounded-xl px-2.5 py-1.5 opacity-70 hover:opacity-95 transition-opacity"
                          style={{
                            backgroundColor: 'var(--fg-glass-nested-bg)',
                            border: '1px solid var(--fg-border-subtle)',
                          }}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void updatePlan(plan.id, { completed: false });
                            }}
                            className="w-4 h-4 rounded flex items-center justify-center shrink-0 cursor-pointer"
                            style={{
                              backgroundColor: 'var(--fg-primary-container)',
                              border: '1px solid var(--fg-primary-container)',
                              color: 'var(--fg-on-primary)',
                            }}
                            title="取消完成"
                            aria-label={`恢复 ${plan.title} 为未完成`}
                          >
                            <Check className="w-3 h-3" strokeWidth={2.5} />
                          </button>

                          <button
                            type="button"
                            onClick={() => openPlannerModal(plan)}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <span
                              className="block text-[12px] line-through truncate"
                              style={{ color: 'var(--fg-text-muted)' }}
                            >
                              {plan.title}
                            </span>
                            {countdown.shortDate && (
                              <span className="fg-mono text-[10px]" style={{ color: 'var(--fg-text-muted)' }}>
                                {countdown.shortDate}
                              </span>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void deletePlan(plan.id);
                            }}
                            className="opacity-0 group-hover:opacity-100 p-1 rounded cursor-pointer transition-opacity hover:bg-white/10"
                            style={{ color: 'var(--fg-error)' }}
                            title="删除"
                            aria-label={`删除 ${plan.title}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="h-px mx-4 shrink-0" style={{ backgroundColor: 'var(--fg-divider)' }} />

          {/* Sticky Bottom Quick-Add Composer */}
          <div className="px-3.5 py-2.5 shrink-0 space-y-2">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={quickTitle}
                onFocus={() => setQuickExpanded(true)}
                onChange={(e) => setQuickTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleQuickSubmit();
                  } else if (e.key === 'Escape') {
                    e.stopPropagation();
                    setQuickExpanded(false);
                    (e.currentTarget as HTMLInputElement).blur();
                  }
                }}
                placeholder="+ 添加考试、作业或计划..."
                className="flex-1 min-w-0 bg-transparent border-0 pb-1 text-[12px] outline-none"
                style={{
                  borderBottom: '1px solid var(--fg-divider)',
                  color: 'var(--fg-text-primary)',
                }}
              />
              <button
                type="button"
                onClick={() => setQuickExpanded((v) => !v)}
                className="w-6 h-6 rounded-md flex items-center justify-center shrink-0 cursor-pointer transition-colors hover:bg-white/10"
                style={{
                  color: quickExpanded || quickDate ? 'var(--fg-primary)' : 'var(--fg-text-muted)',
                }}
                title="展开快捷日期与优先级设置"
                aria-label="切换快捷选项"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            </div>

            {quickExpanded && (
              <div className="space-y-2 pt-0.5">
                {/* Quick Date Chips */}
                <div className="flex items-center gap-1 flex-wrap text-[10.5px]">
                  {(
                    [
                      ['今天', todayStr],
                      ['明天', tomorrowStr],
                      ['+3天', plus3Str],
                      ['+7天', plus7Str],
                    ] as const
                  ).map(([label, val]) => {
                    const active = quickDate === val;
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => {
                          if (active) {
                            setQuickDate('');
                            setQuickTime('');
                          } else {
                            setQuickDate(val);
                          }
                        }}
                        className="px-2 py-0.5 rounded-md cursor-pointer transition-colors"
                        style={
                          active
                            ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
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
                  {quickDate && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuickDate('');
                        setQuickTime('');
                      }}
                      className="px-1.5 py-0.5 rounded-md cursor-pointer inline-flex items-center gap-0.5"
                      style={{ color: 'var(--fg-text-muted)' }}
                      title="清除日期"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {/* Exact Date + Optional Time Picker */}
                <div className="grid grid-cols-2 gap-1.5">
                  <label
                    className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px]"
                    style={{
                      backgroundColor: 'var(--fg-glass-nested-bg)',
                      border: '1px solid var(--fg-border-subtle)',
                      color: 'var(--fg-text-secondary)',
                    }}
                  >
                    <Calendar className="w-3 h-3 shrink-0" style={{ color: 'var(--fg-text-muted)' }} />
                    <input
                      type="date"
                      value={quickDate}
                      onChange={(e) => {
                        const nextDate = e.target.value;
                        setQuickDate(nextDate);
                        if (!nextDate) setQuickTime('');
                      }}
                      className="w-full min-w-0 bg-transparent fg-mono text-[11px] outline-none"
                      style={{ color: 'var(--fg-text-strong)' }}
                      aria-label="截止日期"
                    />
                  </label>
                  <label
                    className={`flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] ${
                      !quickDate ? 'opacity-45' : ''
                    }`}
                    style={{
                      backgroundColor: 'var(--fg-glass-nested-bg)',
                      border: '1px solid var(--fg-border-subtle)',
                      color: 'var(--fg-text-secondary)',
                    }}
                    title={quickDate ? '可选具体时刻' : '请先选择日期'}
                  >
                    <Clock className="w-3 h-3 shrink-0" style={{ color: 'var(--fg-text-muted)' }} />
                    <input
                      type="time"
                      disabled={!quickDate}
                      value={quickTime}
                      onChange={(e) => setQuickTime(e.target.value)}
                      className="w-full min-w-0 bg-transparent fg-mono text-[11px] outline-none disabled:cursor-not-allowed"
                      style={{ color: 'var(--fg-text-strong)' }}
                      aria-label="截止时间"
                    />
                  </label>
                </div>

                {/* Category + Priority Row */}
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-0.5">
                    {PLAN_CATEGORY_ORDER.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setQuickCategory(cat)}
                        className="px-1.5 py-0.5 rounded text-[10.5px] cursor-pointer transition-colors"
                        style={
                          quickCategory === cat
                            ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
                            : { color: 'var(--fg-text-muted)' }
                        }
                      >
                        {PLAN_CATEGORY_META[cat].label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-0.5">
                    {PLAN_PRIORITY_ORDER.map((p) => {
                      const meta = PLAN_PRIORITY_META[p];
                      const active = quickPriority === p;
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setQuickPriority(p)}
                          className="px-1.5 py-0.5 rounded text-[10.5px] font-medium cursor-pointer transition-colors"
                          style={
                            active
                              ? { backgroundColor: meta.tint, color: meta.color }
                              : { color: 'var(--fg-text-muted)' }
                          }
                          title={`优先级：${meta.label}`}
                        >
                          {meta.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Submit / Collapse Row */}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setQuickExpanded(false)}
                    className="text-[11px] cursor-pointer px-1.5 py-0.5 rounded hover:bg-white/10"
                    style={{ color: 'var(--fg-text-muted)' }}
                  >
                    收起
                  </button>
                  <button
                    type="button"
                    disabled={!quickTitle.trim() || submitting}
                    onClick={() => void handleQuickSubmit()}
                    className="px-3 py-1 rounded-lg text-[11.5px] font-medium cursor-pointer disabled:opacity-40 transition-colors"
                    style={{
                      backgroundColor: 'var(--fg-primary-tint)',
                      border: '1px solid var(--fg-border-focus)',
                      color: 'var(--fg-primary)',
                    }}
                  >
                    {submitting ? '保存中...' : '添加计划'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Floating Priority Selector Popover (Portaled so scroll container never clips it) */}
      {priorityMenu && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={priorityMenuRef}
              role="menu"
              aria-label="选择优先级"
              className="fg-glass-modal fg-animate-modal fixed z-50 w-[104px] rounded-xl p-1 space-y-0.5"
              style={{ left: `${priorityMenu.x}px`, top: `${priorityMenu.y}px` }}
            >
              {PLAN_PRIORITY_ORDER.map((p) => {
                const meta = PLAN_PRIORITY_META[p];
                const active = priorityMenu.current === p;
                return (
                  <button
                    key={p}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const targetId = priorityMenu.planId;
                      setPriorityMenu(null);
                      if (p !== priorityMenu.current) {
                        void updatePlan(targetId, { priority: p });
                      }
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[12px] cursor-pointer transition-colors hover:bg-white/10"
                    style={{
                      backgroundColor: active ? meta.tint : 'transparent',
                      color: active ? meta.color : 'var(--fg-text-primary)',
                    }}
                  >
                    <span className="flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: meta.barColor }}
                      />
                      <span>{meta.label}</span>
                    </span>
                    {active && <Check className="w-3 h-3 shrink-0" />}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </aside>
  );
}
