import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Pause,
  Pin,
  Play,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { notifyPomodoroFinished, requestNotificationPermission } from '@/lib/audio';

type PomodoroPhase = 'focus' | 'short' | 'long';

interface PersistedTimer {
  phase: PomodoroPhase;
  running: boolean;
  endAt: number | null; // epoch ms when running
  remainingMs: number;
}

const TIMER_STORAGE_KEY = 'focusguide:pomodoro:v1';

function loadTimer(defaultFocusMs: number): PersistedTimer {
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    if (!raw) {
      return { phase: 'focus', running: false, endAt: null, remainingMs: defaultFocusMs };
    }
    const parsed = JSON.parse(raw) as PersistedTimer;
    if (parsed.running && parsed.endAt) {
      const rem = Math.max(0, parsed.endAt - Date.now());
      return {
        phase: parsed.phase || 'focus',
        running: rem > 0,
        endAt: rem > 0 ? parsed.endAt : null,
        remainingMs: rem > 0 ? rem : defaultFocusMs,
      };
    }
    return {
      phase: parsed.phase || 'focus',
      running: false,
      endAt: null,
      remainingMs: parsed.remainingMs > 0 ? parsed.remainingMs : defaultFocusMs,
    };
  } catch {
    return { phase: 'focus', running: false, endAt: null, remainingMs: defaultFocusMs };
  }
}

export function ProductivityDock() {
  const config = useAppStore((s) => s.config);
  const saveConfig = useAppStore((s) => s.saveConfig);
  const todos = useAppStore((s) => s.todos);
  const createTodo = useAppStore((s) => s.createTodo);
  const updateTodo = useAppStore((s) => s.updateTodo);
  const deleteTodo = useAppStore((s) => s.deleteTodo);
  const showToast = useAppStore((s) => s.showToast);

  const showPomodoro = config.widgets.show_pomodoro;
  const showTodo = config.widgets.show_todo;

  const focusMin = config.widgets.pomodoro_minutes || 25;
  const shortMin = config.widgets.pomodoro_short_break || 5;
  const longMin = config.widgets.pomodoro_long_break || 15;

  const durationMsFor = (phase: PomodoroPhase) => {
    if (phase === 'short') return shortMin * 60 * 1000;
    if (phase === 'long') return longMin * 60 * 1000;
    return focusMin * 60 * 1000;
  };

  const [collapsed, setCollapsed] = useState(false);
  const [editingDurations, setEditingDurations] = useState(false);
  const [draftFocus, setDraftFocus] = useState(focusMin);
  const [draftShort, setDraftShort] = useState(shortMin);
  const [draftLong, setDraftLong] = useState(longMin);

  const [timer, setTimer] = useState<PersistedTimer>(() => loadTimer(focusMin * 60 * 1000));
  const [drawerTab, setDrawerTab] = useState<'todo' | 'note'>('todo');
  const [newTodoText, setNewTodoText] = useState('');
  const [selectedTodoId, setSelectedTodoId] = useState<string | null>(null);
  const [todoDetailDraft, setTodoDetailDraft] = useState('');
  const [savingTodoDetail, setSavingTodoDetail] = useState(false);

  // Sync draft inputs when server config hydrates
  useEffect(() => {
    setDraftFocus(focusMin);
    setDraftShort(shortMin);
    setDraftLong(longMin);
  }, [focusMin, shortMin, longMin]);

  // Persist timer state to localStorage so refresh/tab-switch never loses progress
  useEffect(() => {
    try {
      localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(timer));
    } catch {
      // ignore
    }
  }, [timer]);

  // Timestamp-delta tick (immune to background tab throttling)
  useEffect(() => {
    if (!timer.running || !timer.endAt) return;

    const tick = () => {
      const rem = Math.max(0, (timer.endAt || 0) - Date.now());
      if (rem <= 0) {
        const finishedPhase = timer.phase;
        const nextPhase: PomodoroPhase = finishedPhase === 'focus' ? 'short' : 'focus';
        const nextDuration = durationMsFor(nextPhase);
        setTimer({
          phase: nextPhase,
          running: false,
          endAt: null,
          remainingMs: nextDuration,
        });
        const title = finishedPhase === 'focus' ? '专注时段完成' : '休息结束';
        const body =
          finishedPhase === 'focus'
            ? '已完成一轮专注，起身舒展一下进入短休吧。'
            : '休息时间到，准备开始下一轮专注。';
        notifyPomodoroFinished(title, body);
        showToast(`${title}：${body}`, 'success');
      } else {
        setTimer((prev) => (prev.running ? { ...prev, remainingMs: rem } : prev));
      }
    };

    const id = window.setInterval(tick, 250);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [timer.running, timer.endAt, timer.phase, focusMin, shortMin, longMin]);

  // Todo list & Scratchpad Note
  const todoItems = useMemo(
    () =>
      todos
        .filter((t) => t.type !== 'note')
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.sort_order - b.sort_order || b.created_at - a.created_at),
    [todos],
  );

  const selectedTodo = useMemo(
    () => (selectedTodoId ? todoItems.find((t) => t.id === selectedTodoId) || null : null),
    [todoItems, selectedTodoId],
  );

  useEffect(() => {
    if (selectedTodo) {
      setTodoDetailDraft(selectedTodo.content);
    }
  }, [selectedTodo?.id]);

  useEffect(() => {
    if (!selectedTodo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setSelectedTodoId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [selectedTodo]);

  const noteRecord = useMemo(() => todos.find((t) => t.type === 'note') || null, [todos]);
  const [noteDraft, setNoteDraft] = useState(noteRecord?.content || '');
  const [noteSaveState, setNoteSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const noteDebounceRef = useRef<number | null>(null);
  const noteRecordIdRef = useRef<string | null>(noteRecord?.id || null);

  useEffect(() => {
    noteRecordIdRef.current = noteRecord?.id || null;
    if (noteRecord && noteSaveState === 'idle') {
      setNoteDraft(noteRecord.content);
    }
  }, [noteRecord?.id, noteRecord?.content]);

  if (!showPomodoro && !showTodo) return null;

  const totalPhaseMs = durationMsFor(timer.phase);
  const progress = Math.max(0, Math.min(1, timer.remainingMs / Math.max(1, totalPhaseMs)));
  const totalSeconds = Math.ceil(timer.remainingMs / 1000);
  const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const ss = String(totalSeconds % 60).padStart(2, '0');

  const ringRadius = 23;
  const circumference = 2 * Math.PI * ringRadius;
  const dashOffset = circumference * (1 - progress);

  const togglePlay = () => {
    if (timer.running) {
      const rem = timer.endAt ? Math.max(0, timer.endAt - Date.now()) : timer.remainingMs;
      setTimer({ ...timer, running: false, endAt: null, remainingMs: rem });
    } else {
      void requestNotificationPermission();
      const rem = timer.remainingMs > 0 ? timer.remainingMs : durationMsFor(timer.phase);
      setTimer({ ...timer, running: true, endAt: Date.now() + rem, remainingMs: rem });
    }
  };

  const resetTimer = (phase: PomodoroPhase = timer.phase) => {
    setTimer({
      phase,
      running: false,
      endAt: null,
      remainingMs: durationMsFor(phase),
    });
  };

  const handleSaveDurations = async () => {
    const f = Math.max(1, Math.min(180, Number(draftFocus) || 25));
    const s = Math.max(1, Math.min(60, Number(draftShort) || 5));
    const l = Math.max(1, Math.min(90, Number(draftLong) || 15));
    setEditingDurations(false);
    await saveConfig({
      ...config,
      widgets: {
        ...config.widgets,
        pomodoro_minutes: f,
        pomodoro_short_break: s,
        pomodoro_long_break: l,
      },
    });
    if (!timer.running) {
      const nextMs = (timer.phase === 'short' ? s : timer.phase === 'long' ? l : f) * 60 * 1000;
      setTimer((prev) => ({ ...prev, remainingMs: nextMs }));
    }
  };

  const handleAddTodo = async () => {
    const content = newTodoText.trim();
    if (!content) return;
    setNewTodoText('');
    await createTodo({ type: 'todo', content, completed: false, pinned: false });
  };

  const handleSaveTodoDetail = async () => {
    if (!selectedTodo) return;
    const trimmed = todoDetailDraft.trim();
    if (!trimmed) {
      showToast('待办内容不能为空', 'error');
      return;
    }
    setSavingTodoDetail(true);
    try {
      const updated = await updateTodo(selectedTodo.id, { content: trimmed });
      if (updated) {
        showToast('待办内容已更新', 'success');
        setSelectedTodoId(null);
      }
    } finally {
      setSavingTodoDetail(false);
    }
  };

  const formatTodoTime = (unixSec: number) => {
    if (!unixSec) return '--';
    return new Date(unixSec * 1000).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  };

  const handleNoteChange = (val: string) => {
    setNoteDraft(val);
    setNoteSaveState('saving');
    if (noteDebounceRef.current !== null) {
      window.clearTimeout(noteDebounceRef.current);
    }
    noteDebounceRef.current = window.setTimeout(async () => {
      const id = noteRecordIdRef.current;
      const trimmed = val.trim();
      if (id) {
        if (!trimmed) {
          await deleteTodo(id);
          noteRecordIdRef.current = null;
        } else {
          await updateTodo(id, { content: val });
        }
      } else if (trimmed) {
        const created = await createTodo({ type: 'note', content: val, pinned: true });
        if (created) noteRecordIdRef.current = created.id;
      }
      setNoteSaveState('saved');
      window.setTimeout(() => setNoteSaveState('idle'), 1500);
    }, 600);
  };

  const phaseLabel = timer.phase === 'focus' ? '专注' : timer.phase === 'short' ? '短休' : '长休';

  return (
    <aside
      aria-label="效率与备考面板"
      className="fixed bottom-5 right-5 sm:right-6 z-20 fg-glass rounded-2xl transition-all duration-200"
      style={{ width: collapsed ? 'auto' : '292px' }}
    >
      {/* Header / Collapsed Pill */}
      <div className="flex items-center justify-between gap-3 px-4 py-2.5">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="flex items-center gap-2 text-left cursor-pointer"
        >
          <span
            className="text-[11px] font-medium uppercase tracking-wider"
            style={{ color: 'var(--fg-text-secondary)' }}
          >
            效率面板
          </span>
          {collapsed && showPomodoro && (
            <span className="fg-mono text-[12px] font-medium" style={{ color: 'var(--fg-primary)' }}>
              {phaseLabel} {mm}:{ss}
            </span>
          )}
        </button>

        <div className="flex items-center gap-1">
          {!collapsed && showPomodoro && (
            <button
              type="button"
              onClick={() => setEditingDurations((v) => !v)}
              className="w-6 h-6 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10"
              style={{ color: editingDurations ? 'var(--fg-primary)' : 'var(--fg-text-muted)' }}
              title="自定义番茄钟时长"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="w-6 h-6 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10"
            style={{ color: 'var(--fg-text-secondary)' }}
            title={collapsed ? '展开面板' : '收起面板'}
            aria-label={collapsed ? '展开效率面板' : '收起效率面板'}
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="px-4 pb-4">
          {/* Pomodoro Section */}
          {showPomodoro && (
            <div className="pb-3.5">
              {/* Phase Switcher */}
              <div
                className="grid grid-cols-3 gap-1 p-0.5 rounded-lg mb-3 text-[11px]"
                style={{
                  backgroundColor: 'var(--fg-glass-nested-bg)',
                  border: '1px solid var(--fg-border-subtle)',
                }}
              >
                {(
                  [
                    ['focus', `专注 ${focusMin}m`],
                    ['short', `短休 ${shortMin}m`],
                    ['long', `长休 ${longMin}m`],
                  ] as const
                ).map(([p, label]) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => resetTimer(p)}
                    className="py-1 rounded-md font-medium cursor-pointer transition-colors"
                    style={
                      timer.phase === p
                        ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
                        : { color: 'var(--fg-text-secondary)' }
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>

              {editingDurations ? (
                <div className="space-y-2 mb-2">
                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    <label className="space-y-1">
                      <span style={{ color: 'var(--fg-text-muted)' }}>专注(分)</span>
                      <input
                        type="number"
                        min={1}
                        max={180}
                        value={draftFocus}
                        onChange={(e) => setDraftFocus(Number(e.target.value))}
                        className="w-full rounded-md px-2 py-1 fg-mono text-[12px] outline-none"
                        style={{
                          backgroundColor: 'var(--fg-glass-nested-bg)',
                          border: '1px solid var(--fg-border-subtle)',
                          color: 'var(--fg-text-strong)',
                        }}
                      />
                    </label>
                    <label className="space-y-1">
                      <span style={{ color: 'var(--fg-text-muted)' }}>短休(分)</span>
                      <input
                        type="number"
                        min={1}
                        max={60}
                        value={draftShort}
                        onChange={(e) => setDraftShort(Number(e.target.value))}
                        className="w-full rounded-md px-2 py-1 fg-mono text-[12px] outline-none"
                        style={{
                          backgroundColor: 'var(--fg-glass-nested-bg)',
                          border: '1px solid var(--fg-border-subtle)',
                          color: 'var(--fg-text-strong)',
                        }}
                      />
                    </label>
                    <label className="space-y-1">
                      <span style={{ color: 'var(--fg-text-muted)' }}>长休(分)</span>
                      <input
                        type="number"
                        min={1}
                        max={90}
                        value={draftLong}
                        onChange={(e) => setDraftLong(Number(e.target.value))}
                        className="w-full rounded-md px-2 py-1 fg-mono text-[12px] outline-none"
                        style={{
                          backgroundColor: 'var(--fg-glass-nested-bg)',
                          border: '1px solid var(--fg-border-subtle)',
                          color: 'var(--fg-text-strong)',
                        }}
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSaveDurations()}
                    className="w-full py-1 rounded-lg text-[12px] font-medium cursor-pointer"
                    style={{
                      backgroundColor: 'var(--fg-primary-tint)',
                      border: '1px solid var(--fg-border-focus)',
                      color: 'var(--fg-primary)',
                    }}
                  >
                    应用时长设置
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="relative w-14 h-14 flex items-center justify-center shrink-0">
                      <svg className="w-14 h-14 -rotate-90" viewBox="0 0 56 56">
                        <circle
                          cx="28"
                          cy="28"
                          r={ringRadius}
                          fill="none"
                          stroke="var(--fg-track-bg)"
                          strokeWidth="2.5"
                        />
                        <circle
                          cx="28"
                          cy="28"
                          r={ringRadius}
                          fill="none"
                          stroke="var(--fg-primary-container)"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          strokeDasharray={circumference}
                          strokeDashoffset={dashOffset}
                          style={{ transition: 'stroke-dashoffset 250ms linear' }}
                        />
                      </svg>
                      <span
                        className="absolute fg-mono text-[12px] font-medium"
                        style={{ color: 'var(--fg-text-strong)' }}
                      >
                        {mm}:{ss}
                      </span>
                    </div>
                    <div>
                      <div className="text-[14px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
                        {timer.running ? `${phaseLabel}中` : `准备${phaseLabel}`}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                        时间戳防漂移计时
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={togglePlay}
                      className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer active:scale-95 transition-colors"
                      style={{
                        backgroundColor: 'var(--fg-primary-tint)',
                        border: '1px solid var(--fg-border-focus)',
                        color: 'var(--fg-primary)',
                      }}
                      title={timer.running ? '暂停' : '开始'}
                      aria-label={timer.running ? '暂停番茄钟' : '开始番茄钟'}
                    >
                      {timer.running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => resetTimer()}
                      className="fg-glass-nested w-8 h-8 rounded-full flex items-center justify-center cursor-pointer active:scale-95"
                      style={{ color: 'var(--fg-text-secondary)' }}
                      title="重置当前计时"
                      aria-label="重置番茄钟"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Hairline Divider */}
          {showPomodoro && showTodo && (
            <div className="h-px my-1" style={{ backgroundColor: 'var(--fg-divider)' }} />
          )}

          {/* Todo & Notes Section */}
          {showTodo && (
            <div className="pt-2.5">
              <div className="flex items-center justify-between mb-2.5">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setDrawerTab('todo')}
                    className="px-2 py-0.5 rounded-md text-[12px] font-medium cursor-pointer transition-colors"
                    style={
                      drawerTab === 'todo'
                        ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
                        : { color: 'var(--fg-text-muted)' }
                    }
                  >
                    待办清单
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerTab('note')}
                    className="px-2 py-0.5 rounded-md text-[12px] font-medium cursor-pointer transition-colors"
                    style={
                      drawerTab === 'note'
                        ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
                        : { color: 'var(--fg-text-muted)' }
                    }
                  >
                    自由便签
                  </button>
                </div>

                {drawerTab === 'note' && noteSaveState !== 'idle' && (
                  <span className="text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                    {noteSaveState === 'saving' ? '保存中...' : '已同步'}
                  </span>
                )}
                {drawerTab === 'todo' && (
                  <span className="fg-mono text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                    {todoItems.filter((t) => !t.completed).length} 待完成
                  </span>
                )}
              </div>

              {drawerTab === 'todo' ? (
                <>
                  <ul className="space-y-1.5 max-h-36 overflow-y-auto fg-scroll mb-2.5 pr-0.5">
                    {todoItems.length === 0 && (
                      <li className="text-[12px] py-2 text-center" style={{ color: 'var(--fg-text-muted)' }}>
                        暂无待办事项
                      </li>
                    )}
                    {todoItems.map((item) => (
                      <li
                        key={item.id}
                        className="group flex items-center justify-between gap-2 text-[12px] py-0.5"
                      >
                        {/* Only clicking the checkbox toggles completion */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void updateTodo(item.id, { completed: !item.completed });
                          }}
                          className="w-4 h-4 rounded flex items-center justify-center shrink-0 cursor-pointer transition-colors hover:opacity-90"
                          style={
                            item.completed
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
                          title={item.completed ? '标记为未完成' : '勾选完成'}
                          aria-label={item.completed ? `取消完成 ${item.content}` : `完成 ${item.content}`}
                        >
                          {item.completed && <Check className="w-3 h-3" strokeWidth={2.5} />}
                        </button>

                        {/* Clicking the item text opens the detail floating modal */}
                        <button
                          type="button"
                          onClick={() => setSelectedTodoId(item.id)}
                          className="min-w-0 text-left cursor-pointer flex-1 rounded px-1 py-0.5 -mx-1 transition-colors hover:bg-white/10"
                          title="点击查看 / 编辑待办详情"
                        >
                          <span
                            className={`block truncate ${item.completed ? 'line-through' : ''}`}
                            style={{
                              color: item.completed ? 'var(--fg-text-muted)' : 'var(--fg-text-primary)',
                            }}
                          >
                            {item.content}
                          </span>
                        </button>

                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            onClick={() => void updateTodo(item.id, { pinned: !item.pinned })}
                            className="p-1 rounded cursor-pointer hover:bg-white/10"
                            style={{ color: item.pinned ? 'var(--fg-primary)' : 'var(--fg-text-muted)' }}
                            title={item.pinned ? '取消置顶' : '置顶'}
                          >
                            <Pin className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteTodo(item.id)}
                            className="p-1 rounded cursor-pointer hover:bg-white/10"
                            style={{ color: 'var(--fg-error)' }}
                            title="删除"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>

                  <input
                    type="text"
                    value={newTodoText}
                    onChange={(e) => setNewTodoText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddTodo();
                      }
                    }}
                    placeholder="+ 添加待办（回车保存）"
                    className="w-full bg-transparent border-0 pb-1 text-[12px] outline-none"
                    style={{
                      borderBottom: '1px solid var(--fg-divider)',
                      color: 'var(--fg-text-primary)',
                    }}
                  />
                </>
              ) : (
                <textarea
                  value={noteDraft}
                  onChange={(e) => handleNoteChange(e.target.value)}
                  rows={5}
                  placeholder="随手记录备考要点、命令片段或灵感，自动防抖同步..."
                  className="w-full rounded-xl p-2.5 text-[12px] leading-relaxed outline-none resize-none fg-scroll"
                  style={{
                    backgroundColor: 'var(--fg-glass-nested-bg)',
                    border: '1px solid var(--fg-border-subtle)',
                    color: 'var(--fg-text-primary)',
                  }}
                />
              )}
            </div>
          )}
        </div>
      )}

      {/* Todo Item Detail & Editor Floating Modal */}
      {selectedTodo && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="fg-scrim fg-animate-fade fixed inset-0 z-50 flex items-center justify-center p-4"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setSelectedTodoId(null);
              }}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-label="待办详情"
                className="fg-glass-modal fg-animate-modal w-full max-w-[460px] rounded-2xl overflow-hidden flex flex-col"
              >
                <div
                  className="px-5 py-3.5 flex items-center justify-between gap-3"
                  style={{ borderBottom: '1px solid var(--fg-divider)' }}
                >
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void updateTodo(selectedTodo.id, { completed: !selectedTodo.completed })}
                      className="w-4 h-4 rounded flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                      style={
                        selectedTodo.completed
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
                      title={selectedTodo.completed ? '取消完成' : '勾选完成'}
                    >
                      {selectedTodo.completed && <Check className="w-3 h-3" strokeWidth={2.5} />}
                    </button>
                    <span className="text-[14px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
                      待办详情
                    </span>
                    <span
                      className="px-2 py-0.5 rounded-full text-[11px]"
                      style={
                        selectedTodo.completed
                          ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
                          : { backgroundColor: 'var(--fg-glass-nested-bg)', color: 'var(--fg-text-secondary)' }
                      }
                    >
                      {selectedTodo.completed ? '已完成' : '待完成'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void updateTodo(selectedTodo.id, { pinned: !selectedTodo.pinned })}
                      className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10"
                      style={{ color: selectedTodo.pinned ? 'var(--fg-primary)' : 'var(--fg-text-muted)' }}
                      title={selectedTodo.pinned ? '取消置顶' : '置顶'}
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await deleteTodo(selectedTodo.id);
                        if (ok) setSelectedTodoId(null);
                      }}
                      className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10"
                      style={{ color: 'var(--fg-error)' }}
                      title="删除待办"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedTodoId(null)}
                      className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors hover:bg-white/10"
                      style={{ color: 'var(--fg-text-secondary)' }}
                      aria-label="关闭待办详情"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="p-5 space-y-3">
                  <textarea
                    value={todoDetailDraft}
                    onChange={(e) => setTodoDetailDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault();
                        void handleSaveTodoDetail();
                      }
                    }}
                    rows={5}
                    placeholder="输入完整的待办事项内容..."
                    className="w-full rounded-xl p-3 text-[13px] leading-relaxed outline-none resize-y fg-scroll"
                    style={{
                      backgroundColor: 'var(--fg-glass-nested-bg)',
                      border: '1px solid var(--fg-border-subtle)',
                      color: 'var(--fg-text-strong)',
                    }}
                  />

                  <div className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                    <span className="fg-mono">
                      创建于 {formatTodoTime(selectedTodo.created_at)}
                      {selectedTodo.updated_at && selectedTodo.updated_at !== selectedTodo.created_at
                        ? ` · 更新于 ${formatTodoTime(selectedTodo.updated_at)}`
                        : ''}
                    </span>
                    <span className="hidden sm:inline">Ctrl + Enter 保存</span>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setSelectedTodoId(null)}
                      className="px-3.5 py-1.5 rounded-lg text-[12px] cursor-pointer transition-colors hover:bg-white/10"
                      style={{ color: 'var(--fg-text-secondary)' }}
                    >
                      关闭
                    </button>
                    <button
                      type="button"
                      disabled={savingTodoDetail || todoDetailDraft.trim() === selectedTodo.content}
                      onClick={() => void handleSaveTodoDetail()}
                      className="px-4 py-1.5 rounded-lg text-[12px] font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                      style={{
                        backgroundColor: 'var(--fg-primary-tint)',
                        border: '1px solid var(--fg-border-focus)',
                        color: 'var(--fg-primary)',
                      }}
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingTodoDetail ? '保存中...' : '保存修改'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </aside>
  );
}
