import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  GripVertical,
  KeyRound,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Server,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { ApiError, api } from '@/lib/api';
import { useAppStore } from '@/store/useAppStore';
import {
  formatBytes,
  formatLastSeenAgo,
  formatSpeedFull,
  formatUptime,
} from '@/lib/format';
import { OSIcon, OS_PRESETS } from '@/lib/osIcon';
import { REGION_PRESETS, RegionFlag, formatRegionDisplay } from '@/lib/regionFlag';
import { UptimeStatusBar } from '@/components/UptimeStatusBar';
import type { NodeReorderItem, NodeTelemetry, ProbeNode } from '@/types';

// Lazy-load the interactive charts & 1-year historical detail view on demand
const NodeDetailView = lazy(() => import('@/components/NodeDetailView'));

function sortGroupsByOrder<T extends { name: string }>(items: T[], order: string[]): T[] {
  const rank = new Map<string, number>();
  order.forEach((g, idx) => rank.set(g, idx));
  return [...items].sort((a, b) => {
    const ra = rank.has(a.name) ? rank.get(a.name)! : order.length + 1000;
    const rb = rank.has(b.name) ? rank.get(b.name)! : order.length + 1000;
    if (ra !== rb) return ra - rb;
    return a.name.localeCompare(b.name);
  });
}

function SortableGroupPill({
  name,
  count,
  idx,
  total,
  onMove,
}: {
  name: string;
  count: number;
  idx: number;
  total: number;
  onMove: (from: number, to: number) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: name });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    backgroundColor: 'var(--fg-glass-base-bg)',
    border: '1px solid var(--fg-border-subtle)',
    color: 'var(--fg-text-primary)',
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-full text-[12px] select-none"
    >
      <span
        {...attributes}
        {...listeners}
        className="cursor-grab active:cursor-grabbing opacity-60 hover:opacity-100 touch-none flex items-center"
        title="拖拽调整分组顺序"
      >
        <GripVertical className="w-3.5 h-3.5" />
      </span>
      <span className="font-medium">{name}</span>
      <span className="fg-mono text-[10.5px] opacity-65">({count})</span>
      <div className="inline-flex items-center gap-0.5 ml-0.5">
        <button
          type="button"
          disabled={idx === 0}
          onClick={() => onMove(idx, idx - 1)}
          className="p-0.5 rounded-full cursor-pointer hover:bg-white/10 disabled:opacity-25 disabled:cursor-default"
          title="前移分组"
        >
          <ArrowLeft className="w-3 h-3" />
        </button>
        <button
          type="button"
          disabled={idx === total - 1}
          onClick={() => onMove(idx, idx + 1)}
          className="p-0.5 rounded-full cursor-pointer hover:bg-white/10 disabled:opacity-25 disabled:cursor-default"
          title="后移分组"
        >
          <ArrowRight className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
}

function SortableNodeManageRow({
  node,
  idx,
  total,
  isEditing,
  children,
  onMove,
}: {
  node: ProbeNode;
  idx: number;
  total: number;
  isEditing: boolean;
  children: React.ReactNode;
  onMove: (from: number, to: number) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: node.id,
    disabled: isEditing,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
  };

  return (
    <div ref={setNodeRef} style={style} className="fg-glass-nested rounded-xl px-3.5 py-3 flex items-start gap-2.5">
      {!isEditing && (
        <div className="flex flex-col items-center gap-0.5 pt-0.5 shrink-0" style={{ color: 'var(--fg-text-muted)' }}>
          <button
            type="button"
            disabled={idx === 0}
            onClick={() => onMove(idx, idx - 1)}
            className="p-0.5 rounded hover:bg-white/10 cursor-pointer disabled:opacity-25 disabled:cursor-default"
            title="上移节点"
          >
            <ArrowUp className="w-3 h-3" />
          </button>
          <span
            {...attributes}
            {...listeners}
            className="cursor-grab active:cursor-grabbing opacity-60 hover:opacity-100 touch-none py-0.5"
            title="拖拽排序"
          >
            <GripVertical className="w-3.5 h-3.5" />
          </span>
          <button
            type="button"
            disabled={idx === total - 1}
            onClick={() => onMove(idx, idx + 1)}
            className="p-0.5 rounded hover:bg-white/10 cursor-pointer disabled:opacity-25 disabled:cursor-default"
            title="下移节点"
          >
            <ArrowDown className="w-3 h-3" />
          </button>
        </div>
      )}
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}

function ResourceBar({
  label,
  spec,
  percent,
  offline,
}: {
  label: string;
  spec: string;
  percent: number | null;
  offline: boolean;
}) {
  const pct = percent === null ? null : Math.max(0, Math.min(100, percent));
  const barColor =
    offline || pct === null
      ? 'var(--fg-text-muted)'
      : pct >= 85
        ? 'var(--fg-error)'
        : pct >= 70
          ? 'var(--fg-tertiary-container)'
          : 'var(--fg-primary-container)';

  const textColor =
    offline || pct === null
      ? 'var(--fg-text-muted)'
      : pct >= 85
        ? 'var(--fg-error)'
        : pct >= 70
          ? 'var(--fg-tertiary)'
          : 'var(--fg-text-strong)';

  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between text-[12px]">
        <div className="flex items-baseline gap-2 min-w-0">
          <span className="font-medium" style={{ color: offline ? 'var(--fg-text-secondary)' : 'var(--fg-text-primary)' }}>
            {label}
          </span>
          {spec && (
            <span className="fg-mono text-[11px] truncate" style={{ color: 'var(--fg-text-muted)' }}>
              {spec}
            </span>
          )}
        </div>
        <span className="fg-mono font-medium shrink-0" style={{ color: textColor }}>
          {pct === null ? '--' : `${pct.toFixed(1)}%`}
        </span>
      </div>
      <div
        className="w-full h-1.5 rounded-full overflow-hidden"
        style={{ backgroundColor: 'var(--fg-track-bg)' }}
      >
        <div
          className="h-full rounded-full transition-all duration-300"
          style={{
            width: `${pct ?? 0}%`,
            backgroundColor: barColor,
          }}
        />
      </div>
    </div>
  );
}

function NodeCard({ node, onSelect }: { node: NodeTelemetry; onSelect: () => void }) {
  const offline = node.status !== 'online';
  const latest = node.latest;
  const regionLabel = formatRegionDisplay(node.region);

  const memPct =
    latest && latest.mem_total > 0 ? (latest.mem_used / latest.mem_total) * 100 : null;
  const diskPct =
    latest && latest.disk_total > 0 ? (latest.disk_used / latest.disk_total) * 100 : null;

  return (
    <article
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className="group fg-glass-nested rounded-2xl p-4 flex flex-col gap-3 transition-all cursor-pointer hover:border-[var(--fg-border-focus)]"
      style={{ opacity: offline ? 0.8 : 1 }}
      title="点击查看节点详情、历史折线图与在线状态条"
    >
      {/* Card Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{
              backgroundColor: offline ? 'var(--fg-text-muted)' : 'var(--fg-status-online)',
            }}
          />
          <h3 className="text-[15px] font-medium truncate" style={{ color: 'var(--fg-text-strong)' }}>
            {node.name}
          </h3>
          {offline && (
            <span
              className="px-2 py-0.5 rounded-full text-[10px] shrink-0"
              style={{
                backgroundColor: 'var(--fg-track-bg)',
                color: 'var(--fg-text-secondary)',
              }}
            >
              离线
            </span>
          )}
          {node.is_mock && (
            <span
              className="px-1.5 py-0.5 rounded text-[10px] fg-mono shrink-0"
              style={{
                backgroundColor: 'var(--fg-primary-tint)',
                color: 'var(--fg-primary)',
              }}
            >
              MOCK
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {node.region && (
            <span
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px]"
              style={{
                backgroundColor: 'var(--fg-track-bg)',
                color: 'var(--fg-text-secondary)',
              }}
              title={node.region}
            >
              <RegionFlag region={node.region} />
              <span>{regionLabel}</span>
            </span>
          )}
          {node.os && (
            <span
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] hidden sm:inline-flex"
              style={{
                backgroundColor: 'var(--fg-track-bg)',
                color: 'var(--fg-text-secondary)',
              }}
            >
              <OSIcon os={node.os} />
              <span className="max-w-[96px] truncate">{node.os}</span>
            </span>
          )}
        </div>
      </div>

      {/* Resource Progress Bars */}
      <div className="space-y-2">
        <ResourceBar
          label="CPU"
          spec={latest?.cpu_cores ? `${latest.cpu_cores} vCPU` : latest ? `Load ${latest.load_1.toFixed(2)}` : ''}
          percent={offline || !latest ? null : latest.cpu_usage}
          offline={offline}
        />
        <ResourceBar
          label="内存"
          spec={latest && latest.mem_total > 0 ? `${formatBytes(latest.mem_used)} / ${formatBytes(latest.mem_total)}` : ''}
          percent={offline ? null : memPct}
          offline={offline}
        />
        <ResourceBar
          label="磁盘"
          spec={
            latest && latest.disk_total > 0
              ? `${formatBytes(latest.disk_used)} / ${formatBytes(latest.disk_total)}`
              : offline
                ? '最后已知'
                : ''
          }
          percent={diskPct}
          offline={offline}
        />
      </div>

      {/* 24h Red/Amber/Green Uptime Status Bar */}
      {node.uptime_24h && node.uptime_24h.length > 0 && (
        <div onClick={(e) => e.stopPropagation()} className="pt-0.5">
          <UptimeStatusBar
            buckets={node.uptime_24h}
            overallPct={node.uptime_24h_pct}
            range="24h"
            compact
          />
        </div>
      )}

      {/* Telemetry Footer: Live Bandwidth + 1-Year Total Traffic + Latency/Uptime */}
      <div
        className="pt-2.5 space-y-1.5 fg-mono text-[11px]"
        style={{
          borderTop: '1px solid var(--fg-divider)',
          color: offline ? 'var(--fg-text-muted)' : 'var(--fg-text-secondary)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span>↑ {formatSpeedFull(latest?.net_out_speed ?? 0)}</span>
          <span>↓ {formatSpeedFull(latest?.net_in_speed ?? 0)}</span>
          <span>{offline || !latest ? '延迟 --' : `${Math.round(latest.latency_ms)} ms`}</span>
          <span>{offline ? formatLastSeenAgo(node.last_seen) : `在线 ${formatUptime(latest?.uptime ?? 0)}`}</span>
        </div>
        <div className="flex items-center justify-between gap-2 text-[10.5px]" style={{ color: 'var(--fg-text-muted)' }}>
          <span>
            总流量 ↑ {formatBytes(node.traffic_total_out ?? 0)} · ↓ {formatBytes(node.traffic_total_in ?? 0)}
          </span>
          <span
            className="opacity-70 group-hover:opacity-100 transition-opacity font-sans"
            style={{ color: 'var(--fg-primary)' }}
          >
            详情 →
          </span>
        </div>
      </div>
    </article>
  );
}

export function TelemetryModal() {
  const open = useAppStore((s) => s.telemetryModalOpen);
  const setOpen = useAppStore((s) => s.setTelemetryModalOpen);
  const telemetry = useAppStore((s) => s.telemetry);
  const connected = useAppStore((s) => s.telemetryConnected);
  const setTelemetry = useAppStore((s) => s.setTelemetry);
  const setAuthModalOpen = useAppStore((s) => s.setAuthModalOpen);
  const showToast = useAppStore((s) => s.showToast);

  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [groupFilter, setGroupFilter] = useState<string>('all');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [manageMode, setManageMode] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Node CRUD & Reorder state
  const [registeredNodes, setRegisteredNodes] = useState<ProbeNode[]>([]);
  const [customGroupOrder, setCustomGroupOrder] = useState<string[]>([]);
  const [loadingNodes, setLoadingNodes] = useState(false);
  const [newName, setNewName] = useState('');
  const [newGroup, setNewGroup] = useState('Production');
  const [newRegion, setNewRegion] = useState('JP 东京');
  const [newOS, setNewOS] = useState('Debian 12');
  const [justCreatedNode, setJustCreatedNode] = useState<ProbeNode | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Inline Edit Node state
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editGroup, setEditGroup] = useState('');
  const [editRegion, setEditRegion] = useState('');
  const [editOS, setEditOS] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmRotateId, setConfirmRotateId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
  );

  // Sync group order from live telemetry broadcasts
  useEffect(() => {
    if (telemetry?.group_order) {
      setCustomGroupOrder(telemetry.group_order);
    }
  }, [telemetry?.group_order]);

  const loadRegisteredNodes = async (silent = false) => {
    setLoadingNodes(true);
    try {
      const list = await api.listNodes();
      setRegisteredNodes(list);
    } catch (err) {
      if (!silent) {
        if (err instanceof ApiError && err.status === 401) {
          setAuthModalOpen(true);
          showToast('管理探针节点需要先验证管理员密码', 'error');
          setManageMode(false);
        } else {
          showToast('加载节点列表失败', 'error');
        }
      }
    } finally {
      setLoadingNodes(false);
    }
  };

  useEffect(() => {
    if (open && manageMode) {
      void loadRegisteredNodes(false);
    }
  }, [open, manageMode]);

  useEffect(() => {
    if (open && selectedNodeId && registeredNodes.length === 0) {
      void loadRegisteredNodes(true);
    }
  }, [open, selectedNodeId]);

  useEffect(() => {
    if (!open) {
      setSelectedNodeId(null);
      setEditingNodeId(null);
      setConfirmRotateId(null);
    }
  }, [open]);

  const nodes = telemetry?.nodes || [];
  const effectiveGroupOrder = telemetry?.group_order?.length ? telemetry.group_order : customGroupOrder;

  const groupsMeta = useMemo(() => {
    const map = new Map<string, { name: string; total: number; online: number }>();
    for (const n of nodes) {
      const g = n.group_name?.trim() || 'Default';
      const entry = map.get(g) || { name: g, total: 0, online: 0 };
      entry.total += 1;
      if (n.status === 'online') entry.online += 1;
      map.set(g, entry);
    }
    return sortGroupsByOrder(Array.from(map.values()), effectiveGroupOrder);
  }, [nodes, effectiveGroupOrder]);

  const existingGroupNames = useMemo(() => {
    const set = new Set<string>(['Production', 'Default']);
    for (const n of nodes) {
      if (n.group_name) set.add(n.group_name);
    }
    for (const n of registeredNodes) {
      if (n.group_name) set.add(n.group_name);
    }
    return Array.from(set).sort();
  }, [nodes, registeredNodes]);

  useEffect(() => {
    if (groupFilter !== 'all' && !groupsMeta.some((g) => g.name === groupFilter)) {
      setGroupFilter('all');
    }
  }, [groupFilter, groupsMeta]);

  const filteredNodes = useMemo(
    () =>
      nodes.filter((n) => {
        if (statusFilter !== 'all' && n.status !== statusFilter) return false;
        const g = n.group_name?.trim() || 'Default';
        if (groupFilter !== 'all' && g !== groupFilter) return false;
        return true;
      }),
    [nodes, statusFilter, groupFilter],
  );

  const groupedSections = useMemo(() => {
    const map = new Map<string, NodeTelemetry[]>();
    for (const n of filteredNodes) {
      const g = n.group_name?.trim() || 'Default';
      const arr = map.get(g) || [];
      arr.push(n);
      map.set(g, arr);
    }
    const list = Array.from(map.entries()).map(([name, items]) => ({
      name,
      items,
      onlineCount: items.filter((i) => i.status === 'online').length,
    }));
    return sortGroupsByOrder(list, effectiveGroupOrder);
  }, [filteredNodes, effectiveGroupOrder]);

  // Registered nodes grouped & sorted for management drag-reorder view
  const managedGroups = useMemo(() => {
    const map = new Map<string, ProbeNode[]>();
    for (const n of registeredNodes) {
      const g = n.group_name?.trim() || 'Default';
      const arr = map.get(g) || [];
      arr.push(n);
      map.set(g, arr);
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.created_at - b.created_at);
    }
    const list = Array.from(map.entries()).map(([name, items]) => ({ name, items }));
    return sortGroupsByOrder(list, customGroupOrder);
  }, [registeredNodes, customGroupOrder]);

  const selectedNode = useMemo(
    () => (selectedNodeId ? nodes.find((n) => n.id === selectedNodeId) || null : null),
    [nodes, selectedNodeId],
  );

  if (!open) return null;

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      const snap = await api.getTelemetrySnapshot();
      setTelemetry(snap);
    } finally {
      window.setTimeout(() => setRefreshing(false), 350);
    }
  };

  const persistReorder = async (nextGroupOrder?: string[], nextNodes?: ProbeNode[]) => {
    const prevOrder = customGroupOrder;
    const prevNodes = registeredNodes;
    if (nextGroupOrder) setCustomGroupOrder(nextGroupOrder);
    if (nextNodes) setRegisteredNodes(nextNodes);

    const payload: { group_order?: string[]; nodes?: NodeReorderItem[] } = {};
    if (nextGroupOrder) payload.group_order = nextGroupOrder;
    if (nextNodes) {
      payload.nodes = nextNodes.map((n, idx) => ({
        id: n.id,
        group_name: n.group_name,
        sort_order: idx,
      }));
    }

    try {
      const res = await api.reorderNodes(payload);
      if (res.group_order) setCustomGroupOrder(res.group_order);
      if (res.nodes) setRegisteredNodes(res.nodes);
      const snap = await api.getTelemetrySnapshot().catch(() => null);
      if (snap) setTelemetry(snap);
    } catch (err) {
      setCustomGroupOrder(prevOrder);
      setRegisteredNodes(prevNodes);
      if (err instanceof ApiError && err.status === 401) {
        setAuthModalOpen(true);
      }
      showToast(err instanceof Error ? err.message : '保存排序失败', 'error');
    }
  };

  const handleMoveGroup = (fromIdx: number, toIdx: number) => {
    const names = managedGroups.map((g) => g.name);
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= names.length || toIdx >= names.length || fromIdx === toIdx) return;
    const reordered = arrayMove(names, fromIdx, toIdx);
    void persistReorder(reordered, undefined);
  };

  const handleGroupDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const names = managedGroups.map((g) => g.name);
    const oldIdx = names.indexOf(String(active.id));
    const newIdx = names.indexOf(String(over.id));
    if (oldIdx < 0 || newIdx < 0 || oldIdx === newIdx) return;
    void persistReorder(arrayMove(names, oldIdx, newIdx), undefined);
  };

  const handleReorderNodesInGroup = (groupName: string, fromIdx: number, toIdx: number) => {
    const targetGroup = managedGroups.find((g) => g.name === groupName);
    if (!targetGroup) return;
    const items = targetGroup.items;
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= items.length || toIdx >= items.length || fromIdx === toIdx) return;

    const reorderedGroupItems = arrayMove(items, fromIdx, toIdx);
    const flattened: ProbeNode[] = [];
    for (const g of managedGroups) {
      const list = g.name === groupName ? reorderedGroupItems : g.items;
      for (const item of list) {
        flattened.push({ ...item, sort_order: flattened.length });
      }
    }
    void persistReorder(undefined, flattened);
  };

  const handleNodeDragEnd = (groupName: string, event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const targetGroup = managedGroups.find((g) => g.name === groupName);
    if (!targetGroup) return;
    const oldIdx = targetGroup.items.findIndex((n) => n.id === String(active.id));
    const newIdx = targetGroup.items.findIndex((n) => n.id === String(over.id));
    if (oldIdx < 0 || newIdx < 0 || oldIdx === newIdx) return;
    handleReorderNodesInGroup(groupName, oldIdx, newIdx);
  };

  const handleCreateNode = async () => {
    if (!newName.trim()) {
      showToast('请输入节点名称', 'error');
      return;
    }
    try {
      const created = await api.createNode({
        name: newName.trim(),
        group_name: newGroup.trim() || 'Default',
        region: newRegion.trim(),
        os: newOS.trim(),
      });
      setJustCreatedNode(created);
      setNewName('');
      await loadRegisteredNodes(false);
      const snap = await api.getTelemetrySnapshot().catch(() => null);
      if (snap) setTelemetry(snap);
      showToast(`节点「${created.name}」已创建并生成上报 Token`, 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthModalOpen(true);
      }
      showToast(err instanceof Error ? err.message : '创建节点失败', 'error');
    }
  };

  const startEditNode = (n: ProbeNode) => {
    setEditingNodeId(n.id);
    setEditName(n.name);
    setEditGroup(n.group_name || 'Default');
    setEditRegion(n.region || '');
    setEditOS(n.os || '');
    setConfirmRotateId(null);
  };

  const handleSaveEditNode = async (id: string) => {
    if (!editName.trim()) {
      showToast('节点名称不能为空', 'error');
      return;
    }
    setSavingEdit(true);
    try {
      const updated = await api.updateNode(id, {
        name: editName.trim(),
        group_name: editGroup.trim() || 'Default',
        region: editRegion.trim(),
        os: editOS.trim(),
      });
      setRegisteredNodes((prev) => prev.map((n) => (n.id === id ? { ...n, ...updated } : n)));
      setEditingNodeId(null);
      const snap = await api.getTelemetrySnapshot().catch(() => null);
      if (snap) setTelemetry(snap);
      showToast(`已更新节点「${updated.name}」`, 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthModalOpen(true);
      }
      showToast(err instanceof Error ? err.message : '更新节点失败', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRotateToken = async (n: ProbeNode) => {
    try {
      const updated = await api.updateNode(n.id, { rotate_token: true });
      setRegisteredNodes((prev) => prev.map((item) => (item.id === n.id ? { ...item, ...updated } : item)));
      setJustCreatedNode(updated);
      setConfirmRotateId(null);
      showToast(`已为「${n.name}」轮换新 Token，请同步更新探针配置`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '轮换 Token 失败', 'error');
    }
  };

  const handleDeleteNode = async (id: string, name: string) => {
    try {
      await api.deleteNode(id);
      setRegisteredNodes((prev) => prev.filter((n) => n.id !== id));
      if (justCreatedNode?.id === id) setJustCreatedNode(null);
      if (selectedNodeId === id) setSelectedNodeId(null);
      if (editingNodeId === id) setEditingNodeId(null);
      const snap = await api.getTelemetrySnapshot().catch(() => null);
      if (snap) setTelemetry(snap);
      showToast(`已删除节点「${name}」`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除节点失败', 'error');
    }
  };

  const buildDeploySnippet = (token: string) => {
    const base = window.location.origin;
    return `focusguide-agent --server ${base} --token ${token} --interval 2s\n# 如服务端开启 mTLS，追加参数：--client-cert /etc/focusguide/mtls/client.crt --client-key /etc/focusguide/mtls/client.key`;
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      showToast('已复制到剪贴板', 'success');
      window.setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      showToast('复制失败，请手动选中复制', 'error');
    }
  };

  const jumpToEditFromDetail = async (node: NodeTelemetry) => {
    setSelectedNodeId(null);
    setManageMode(true);
    try {
      const list = await api.listNodes();
      setRegisteredNodes(list);
      const found = list.find((item) => item.id === node.id);
      if (found) startEditNode(found);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthModalOpen(true);
        showToast('编辑节点需要先验证管理员密码', 'error');
        setManageMode(false);
      }
    }
  };

  const selectedNodeReg = selectedNodeId ? registeredNodes.find((n) => n.id === selectedNodeId) : null;
  const shouldGroupSections = groupFilter === 'all' && groupedSections.length > 1;

  return (
    <div
      className="fg-scrim fg-animate-fade fixed inset-0 z-40 flex items-center justify-center p-4 sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="服务器节点监控"
        className="fg-glass-telemetry fg-animate-modal w-full max-w-[1120px] max-h-[88vh] rounded-3xl overflow-hidden flex flex-col"
      >
        {/* Header Bar */}
        <header
          className="px-6 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 shrink-0"
          style={{ borderBottom: '1px solid var(--fg-divider)' }}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2 mr-1">
              <span className="relative flex h-2.5 w-2.5">
                {connected && (
                  <span
                    className="fg-animate-pulse absolute inset-0 rounded-full"
                    style={{ backgroundColor: 'var(--fg-status-online)' }}
                  />
                )}
                <span
                  className="relative inline-flex rounded-full h-2.5 w-2.5"
                  style={{ backgroundColor: connected ? 'var(--fg-status-online)' : 'var(--fg-tertiary)' }}
                />
              </span>
              <h2 className="text-[18px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
                服务器节点监控
              </h2>
            </div>

            {telemetry && (
              <div className="flex flex-wrap items-center gap-2 fg-mono text-[11px]">
                <span
                  className="px-2.5 py-1 rounded-full"
                  style={{
                    backgroundColor: 'var(--fg-primary-tint)',
                    color: 'var(--fg-primary)',
                  }}
                >
                  {telemetry.summary.online_nodes}/{telemetry.summary.total_nodes} 在线
                </span>
                <span
                  className="px-2.5 py-1 rounded-full"
                  style={{
                    backgroundColor: 'var(--fg-glass-nested-bg)',
                    border: '1px solid var(--fg-border-subtle)',
                    color: 'var(--fg-text-secondary)',
                  }}
                >
                  总上行 ↑ {formatSpeedFull(telemetry.summary.total_net_out_speed)}
                </span>
                <span
                  className="px-2.5 py-1 rounded-full"
                  style={{
                    backgroundColor: 'var(--fg-glass-nested-bg)',
                    border: '1px solid var(--fg-border-subtle)',
                    color: 'var(--fg-text-secondary)',
                  }}
                >
                  总下行 ↓ {formatSpeedFull(telemetry.summary.total_net_in_speed)}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between lg:justify-end gap-2.5">
            {!manageMode && !selectedNode && (
              <div
                className="inline-flex items-center p-0.5 rounded-full text-[12px]"
                style={{
                  backgroundColor: 'var(--fg-glass-nested-bg)',
                  border: '1px solid var(--fg-border-subtle)',
                }}
              >
                {(
                  [
                    ['all', '全部'],
                    ['online', '在线'],
                    ['offline', '离线'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setStatusFilter(k)}
                    className="px-3 py-1 rounded-full font-medium cursor-pointer transition-colors"
                    style={
                      statusFilter === k
                        ? { backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }
                        : { color: 'var(--fg-text-secondary)' }
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              className="fg-glass-nested w-8 h-8 rounded-full flex items-center justify-center cursor-pointer active:scale-95"
              style={{ color: 'var(--fg-text-secondary)' }}
              title="立即刷新"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => setOpen(false)}
              className="fg-glass-nested w-8 h-8 rounded-full flex items-center justify-center cursor-pointer active:scale-95"
              style={{ color: 'var(--fg-text-secondary)' }}
              aria-label="关闭监控面板"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Body: Lazy Detail View OR Live Grouped Grid OR Node Management + Ordering View */}
        <div className="p-6 overflow-y-auto fg-scroll flex-1">
          {selectedNode && !manageMode ? (
            <Suspense
              fallback={
                <div className="py-20 text-center text-[13px]" style={{ color: 'var(--fg-text-muted)' }}>
                  正在加载节点历史详情与折线图...
                </div>
              }
            >
              <NodeDetailView
                node={selectedNode}
                onBack={() => setSelectedNodeId(null)}
                onEdit={() => void jumpToEditFromDetail(selectedNode)}
                deploySnippet={selectedNodeReg?.token ? buildDeploySnippet(selectedNodeReg.token) : undefined}
              />
            </Suspense>
          ) : !manageMode ? (
            <div className="space-y-4">
              {/* Group Filter Bar */}
              {groupsMeta.length > 1 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] mr-1" style={{ color: 'var(--fg-text-muted)' }}>
                    <Layers className="w-3.5 h-3.5" />
                    <span>分组</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setGroupFilter('all')}
                    className="px-3 py-1 rounded-full text-[12px] font-medium cursor-pointer transition-colors"
                    style={
                      groupFilter === 'all'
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
                    全部分组 ({nodes.length})
                  </button>
                  {groupsMeta.map((g) => {
                    const active = groupFilter === g.name;
                    return (
                      <button
                        key={g.name}
                        type="button"
                        onClick={() => setGroupFilter(g.name)}
                        className="px-3 py-1 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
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
                        <span>{g.name}</span>
                        <span className="fg-mono text-[11px] opacity-80">
                          {g.online}/{g.total}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {filteredNodes.length === 0 ? (
                <div className="py-16 text-center space-y-3">
                  <Server className="w-8 h-8 mx-auto opacity-50" style={{ color: 'var(--fg-text-muted)' }} />
                  <p className="text-[14px]" style={{ color: 'var(--fg-text-secondary)' }}>
                    {nodes.length === 0
                      ? '尚未接入任何服务器监控节点'
                      : '当前筛选条件下没有匹配节点'}
                  </p>
                  {nodes.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setManageMode(true)}
                      className="px-4 py-2 rounded-full text-[13px] font-medium cursor-pointer"
                      style={{
                        backgroundColor: 'var(--fg-primary-tint)',
                        border: '1px solid var(--fg-border-focus)',
                        color: 'var(--fg-primary)',
                      }}
                    >
                      + 新增监控节点
                    </button>
                  )}
                </div>
              ) : shouldGroupSections ? (
                <div className="space-y-5">
                  {groupedSections.map((sec) => {
                    const isCollapsed = !!collapsedGroups[sec.name];
                    return (
                      <div key={sec.name} className="space-y-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedGroups((prev) => ({
                              ...prev,
                              [sec.name]: !prev[sec.name],
                            }))
                          }
                          className="flex items-center gap-2 text-[12px] font-medium cursor-pointer hover:opacity-90"
                          style={{ color: 'var(--fg-text-secondary)' }}
                        >
                          {isCollapsed ? (
                            <ChevronRight className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                          <span>{sec.name}</span>
                          <span
                            className="fg-mono px-2 py-0.5 rounded-full text-[10.5px]"
                            style={{
                              backgroundColor: 'var(--fg-glass-nested-bg)',
                              border: '1px solid var(--fg-border-subtle)',
                              color:
                                sec.onlineCount === sec.items.length
                                  ? 'var(--fg-status-online)'
                                  : 'var(--fg-text-muted)',
                            }}
                          >
                            {sec.onlineCount}/{sec.items.length} 在线
                          </span>
                        </button>
                        {!isCollapsed && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {sec.items.map((node) => (
                              <NodeCard
                                key={node.id}
                                node={node}
                                onSelect={() => setSelectedNodeId(node.id)}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredNodes.map((node) => (
                    <NodeCard
                      key={node.id}
                      node={node}
                      onSelect={() => setSelectedNodeId(node.id)}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Shared datalists for Group / Region / OS presets */}
              <datalist id="fg-group-presets">
                {existingGroupNames.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
              <datalist id="fg-region-presets">
                {REGION_PRESETS.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
              <datalist id="fg-os-presets">
                {OS_PRESETS.map((o) => (
                  <option key={o} value={o} />
                ))}
              </datalist>

              {/* Create Node Form */}
              <div className="fg-glass-nested rounded-2xl p-4 space-y-3">
                <div className="text-[13px] font-medium" style={{ color: 'var(--fg-text-strong)' }}>
                  新增监控节点（自动生成上报 Token）
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="节点名称（如 Tokyo-Edge-01）"
                    className="rounded-lg px-3 py-2 text-[13px] outline-none"
                    style={{
                      backgroundColor: 'var(--fg-glass-base-bg)',
                      border: '1px solid var(--fg-border-subtle)',
                      color: 'var(--fg-text-strong)',
                    }}
                  />
                  <input
                    type="text"
                    list="fg-group-presets"
                    value={newGroup}
                    onChange={(e) => setNewGroup(e.target.value)}
                    placeholder="分组（如 Production）"
                    className="rounded-lg px-3 py-2 text-[13px] outline-none"
                    style={{
                      backgroundColor: 'var(--fg-glass-base-bg)',
                      border: '1px solid var(--fg-border-subtle)',
                      color: 'var(--fg-text-strong)',
                    }}
                  />
                  <div className="relative flex items-center">
                    <span className="absolute left-2.5 pointer-events-none flex items-center">
                      <RegionFlag region={newRegion} />
                    </span>
                    <input
                      type="text"
                      list="fg-region-presets"
                      value={newRegion}
                      onChange={(e) => setNewRegion(e.target.value)}
                      placeholder="地区（如 CN 北京）"
                      className="w-full rounded-lg pl-9 pr-3 py-2 text-[13px] outline-none"
                      style={{
                        backgroundColor: 'var(--fg-glass-base-bg)',
                        border: '1px solid var(--fg-border-subtle)',
                        color: 'var(--fg-text-strong)',
                      }}
                    />
                  </div>
                  <div className="relative flex items-center">
                    <span className="absolute left-2.5 pointer-events-none flex items-center">
                      <OSIcon os={newOS} />
                    </span>
                    <input
                      type="text"
                      list="fg-os-presets"
                      value={newOS}
                      onChange={(e) => setNewOS(e.target.value)}
                      placeholder="系统（如 Debian 12）"
                      className="w-full rounded-lg pl-8 pr-3 py-2 text-[13px] outline-none"
                      style={{
                        backgroundColor: 'var(--fg-glass-base-bg)',
                        border: '1px solid var(--fg-border-subtle)',
                        color: 'var(--fg-text-strong)',
                      }}
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                  <span>
                    地区提示：输入 <code className="fg-mono">CN 北京</code> 将自动精简展示为「旗帜 + 北京」
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCreateNode()}
                    className="px-4 py-1.5 rounded-lg text-[13px] font-medium flex items-center gap-1.5 cursor-pointer shrink-0"
                    style={{
                      backgroundColor: 'var(--fg-primary-tint)',
                      border: '1px solid var(--fg-border-focus)',
                      color: 'var(--fg-primary)',
                    }}
                  >
                    <Plus className="w-4 h-4" />
                    <span>创建节点</span>
                  </button>
                </div>
              </div>

              {/* Newly Created / Rotated Node Deploy Command */}
              {justCreatedNode && justCreatedNode.token && (
                <div
                  className="rounded-2xl p-4 space-y-2"
                  style={{
                    backgroundColor: 'var(--fg-primary-tint)',
                    border: '1px solid var(--fg-border-focus)',
                  }}
                >
                  <div className="flex items-center justify-between text-[13px] font-medium" style={{ color: 'var(--fg-primary)' }}>
                    <span className="flex items-center gap-1.5">
                      <Terminal className="w-4 h-4" />
                      <span>节点「{justCreatedNode.name}」最新探针命令与 Token</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyText('new-cmd', buildDeploySnippet(justCreatedNode.token!))}
                      className="px-2.5 py-1 rounded-md text-[11px] flex items-center gap-1 cursor-pointer"
                      style={{ backgroundColor: 'var(--fg-glass-base-bg)', color: 'var(--fg-text-strong)' }}
                    >
                      {copiedId === 'new-cmd' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>复制探针命令</span>
                    </button>
                  </div>
                  <pre
                    className="fg-mono text-[11px] p-2.5 rounded-lg overflow-x-auto fg-scroll m-0"
                    style={{ backgroundColor: 'var(--fg-glass-base-bg)', color: 'var(--fg-text-primary)' }}
                  >
                    {buildDeploySnippet(justCreatedNode.token)}
                  </pre>
                </div>
              )}

              {/* Server Group Reordering Strip */}
              {managedGroups.length > 1 && (
                <div className="fg-glass-nested rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium flex items-center gap-1.5" style={{ color: 'var(--fg-text-strong)' }}>
                      <Layers className="w-3.5 h-3.5" style={{ color: 'var(--fg-primary)' }} />
                      <span>分组显示顺序</span>
                    </span>
                    <span className="text-[11px]" style={{ color: 'var(--fg-text-muted)' }}>
                      拖拽手柄或点左右箭头即时保存
                    </span>
                  </div>

                  <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragEnd={handleGroupDragEnd}
                  >
                    <SortableContext items={managedGroups.map((g) => g.name)} strategy={horizontalListSortingStrategy}>
                      <div className="flex flex-wrap items-center gap-2">
                        {managedGroups.map((g, idx) => (
                          <SortableGroupPill
                            key={g.name}
                            name={g.name}
                            count={g.items.length}
                            idx={idx}
                            total={managedGroups.length}
                            onMove={handleMoveGroup}
                          />
                        ))}
                      </div>
                    </SortableContext>
                  </DndContext>
                </div>
              )}

              {/* Registered Real Nodes Grouped & Drag-Sortable */}
              <div className="space-y-3">
                <div className="text-[12px] font-medium" style={{ color: 'var(--fg-text-secondary)' }}>
                  已注册节点（{registeredNodes.length}）— 支持拖拽手柄 / 上下箭头调序，以及内联编辑
                </div>
                {loadingNodes ? (
                  <div className="py-8 text-center text-[13px]" style={{ color: 'var(--fg-text-muted)' }}>
                    加载中...
                  </div>
                ) : registeredNodes.length === 0 ? (
                  <div className="py-8 text-center text-[13px]" style={{ color: 'var(--fg-text-muted)' }}>
                    暂无持久化注册节点（Mock 节点仅作开发预览，不写入数据库）
                  </div>
                ) : (
                  <div className="space-y-4">
                    {managedGroups.map((grp) => (
                      <div key={grp.name} className="space-y-2">
                        {managedGroups.length > 1 && (
                          <div className="flex items-center gap-2 text-[11.5px] font-medium px-1" style={{ color: 'var(--fg-text-secondary)' }}>
                            <span>{grp.name}</span>
                            <span className="fg-mono opacity-65">({grp.items.length})</span>
                          </div>
                        )}
                        <DndContext
                          sensors={sensors}
                          collisionDetection={closestCenter}
                          onDragEnd={(e) => handleNodeDragEnd(grp.name, e)}
                        >
                          <SortableContext items={grp.items.map((n) => n.id)} strategy={verticalListSortingStrategy}>
                            <div className="space-y-2">
                              {grp.items.map((n, idx) => {
                                const isEditing = editingNodeId === n.id;
                                const regionLabel = formatRegionDisplay(n.region);
                                return (
                                  <SortableNodeManageRow
                                    key={n.id}
                                    node={n}
                                    idx={idx}
                                    total={grp.items.length}
                                    isEditing={isEditing}
                                    onMove={(from, to) => handleReorderNodesInGroup(grp.name, from, to)}
                                  >
                                    {isEditing ? (
                                      <div className="space-y-3">
                                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                                          <input
                                            type="text"
                                            value={editName}
                                            onChange={(e) => setEditName(e.target.value)}
                                            placeholder="节点名称"
                                            className="rounded-lg px-3 py-1.5 text-[13px] outline-none"
                                            style={{
                                              backgroundColor: 'var(--fg-glass-base-bg)',
                                              border: '1px solid var(--fg-border-focus)',
                                              color: 'var(--fg-text-strong)',
                                            }}
                                          />
                                          <input
                                            type="text"
                                            list="fg-group-presets"
                                            value={editGroup}
                                            onChange={(e) => setEditGroup(e.target.value)}
                                            placeholder="分组"
                                            className="rounded-lg px-3 py-1.5 text-[13px] outline-none"
                                            style={{
                                              backgroundColor: 'var(--fg-glass-base-bg)',
                                              border: '1px solid var(--fg-border-subtle)',
                                              color: 'var(--fg-text-strong)',
                                            }}
                                          />
                                          <div className="relative flex items-center">
                                            <span className="absolute left-2.5 pointer-events-none flex items-center">
                                              <RegionFlag region={editRegion} />
                                            </span>
                                            <input
                                              type="text"
                                              list="fg-region-presets"
                                              value={editRegion}
                                              onChange={(e) => setEditRegion(e.target.value)}
                                              placeholder="地区（如 CN 北京）"
                                              className="w-full rounded-lg pl-9 pr-3 py-1.5 text-[13px] outline-none"
                                              style={{
                                                backgroundColor: 'var(--fg-glass-base-bg)',
                                                border: '1px solid var(--fg-border-subtle)',
                                                color: 'var(--fg-text-strong)',
                                              }}
                                            />
                                          </div>
                                          <div className="relative flex items-center">
                                            <span className="absolute left-2.5 pointer-events-none flex items-center">
                                              <OSIcon os={editOS} />
                                            </span>
                                            <input
                                              type="text"
                                              list="fg-os-presets"
                                              value={editOS}
                                              onChange={(e) => setEditOS(e.target.value)}
                                              placeholder="系统（如 Debian 12）"
                                              className="w-full rounded-lg pl-8 pr-3 py-1.5 text-[13px] outline-none"
                                              style={{
                                                backgroundColor: 'var(--fg-glass-base-bg)',
                                                border: '1px solid var(--fg-border-subtle)',
                                                color: 'var(--fg-text-strong)',
                                              }}
                                            />
                                          </div>
                                        </div>

                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <div className="flex items-center gap-2">
                                            {confirmRotateId === n.id ? (
                                              <>
                                                <span className="text-[11px]" style={{ color: 'var(--fg-tertiary)' }}>
                                                  轮换后旧 Token 立即失效，确定？
                                                </span>
                                                <button
                                                  type="button"
                                                  onClick={() => void handleRotateToken(n)}
                                                  className="px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer"
                                                  style={{ backgroundColor: 'var(--fg-error-container)', color: 'var(--fg-error)' }}
                                                >
                                                  确认轮换
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => setConfirmRotateId(null)}
                                                  className="px-2 py-1 rounded-md text-[11px] cursor-pointer"
                                                  style={{ color: 'var(--fg-text-secondary)' }}
                                                >
                                                  取消
                                                </button>
                                              </>
                                            ) : (
                                              <button
                                                type="button"
                                                onClick={() => setConfirmRotateId(n.id)}
                                                className="px-2.5 py-1 rounded-lg text-[11px] inline-flex items-center gap-1 cursor-pointer hover:bg-white/10"
                                                style={{
                                                  border: '1px solid var(--fg-border-subtle)',
                                                  color: 'var(--fg-text-secondary)',
                                                }}
                                              >
                                                <KeyRound className="w-3 h-3" />
                                                <span>轮换 Token</span>
                                              </button>
                                            )}
                                          </div>

                                          <div className="flex items-center gap-2">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingNodeId(null);
                                                setConfirmRotateId(null);
                                              }}
                                              className="px-3 py-1 rounded-lg text-[12px] cursor-pointer hover:bg-white/10"
                                              style={{ color: 'var(--fg-text-secondary)' }}
                                            >
                                              取消
                                            </button>
                                            <button
                                              type="button"
                                              disabled={savingEdit}
                                              onClick={() => void handleSaveEditNode(n.id)}
                                              className="px-3.5 py-1 rounded-lg text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                              style={{
                                                backgroundColor: 'var(--fg-primary-tint)',
                                                border: '1px solid var(--fg-border-focus)',
                                                color: 'var(--fg-primary)',
                                              }}
                                            >
                                              <Save className="w-3.5 h-3.5" />
                                              <span>{savingEdit ? '保存中...' : '保存修改'}</span>
                                            </button>
                                          </div>
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                        <div className="min-w-0">
                                          <div className="flex flex-wrap items-center gap-2">
                                            <span
                                              className="w-2 h-2 rounded-full shrink-0"
                                              style={{
                                                backgroundColor:
                                                  n.status === 'online' ? 'var(--fg-status-online)' : 'var(--fg-text-muted)',
                                              }}
                                            />
                                            <span className="text-[14px] font-medium truncate" style={{ color: 'var(--fg-text-strong)' }}>
                                              {n.name}
                                            </span>
                                            <span
                                              className="px-2 py-0.5 rounded-full text-[10.5px]"
                                              style={{ backgroundColor: 'var(--fg-primary-tint)', color: 'var(--fg-primary)' }}
                                            >
                                              {n.group_name || 'Default'}
                                            </span>
                                            {n.region && (
                                              <span
                                                className="inline-flex items-center gap-1 text-[11px]"
                                                style={{ color: 'var(--fg-text-secondary)' }}
                                              >
                                                <RegionFlag region={n.region} className="w-[15px] h-[10px]" />
                                                <span>{regionLabel}</span>
                                              </span>
                                            )}
                                            {n.os && (
                                              <span
                                                className="inline-flex items-center gap-1 text-[11px]"
                                                style={{ color: 'var(--fg-text-muted)' }}
                                              >
                                                <OSIcon os={n.os} className="w-3 h-3" />
                                                <span>{n.os}</span>
                                              </span>
                                            )}
                                          </div>
                                          {n.token && (
                                            <div className="fg-mono text-[11px] mt-1 truncate" style={{ color: 'var(--fg-text-secondary)' }}>
                                              Token: {n.token}
                                            </div>
                                          )}
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <button
                                            type="button"
                                            onClick={() => startEditNode(n)}
                                            className="px-2.5 py-1 rounded-lg text-[11px] flex items-center gap-1 cursor-pointer hover:bg-white/10"
                                            style={{
                                              backgroundColor: 'var(--fg-glass-base-bg)',
                                              border: '1px solid var(--fg-border-subtle)',
                                              color: 'var(--fg-text-primary)',
                                            }}
                                          >
                                            <Pencil className="w-3 h-3" />
                                            <span>编辑</span>
                                          </button>
                                          {n.token && (
                                            <>
                                              <button
                                                type="button"
                                                onClick={() => void copyText(`tok-${n.id}`, n.token!)}
                                                className="px-2.5 py-1 rounded-lg text-[11px] flex items-center gap-1 cursor-pointer"
                                                style={{
                                                  backgroundColor: 'var(--fg-glass-base-bg)',
                                                  border: '1px solid var(--fg-border-subtle)',
                                                  color: 'var(--fg-text-primary)',
                                                }}
                                              >
                                                {copiedId === `tok-${n.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                                <span>Token</span>
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => void copyText(`cmd-${n.id}`, buildDeploySnippet(n.token!))}
                                                className="px-2.5 py-1 rounded-lg text-[11px] flex items-center gap-1 cursor-pointer"
                                                style={{
                                                  backgroundColor: 'var(--fg-primary-tint)',
                                                  color: 'var(--fg-primary)',
                                                }}
                                              >
                                                <Terminal className="w-3 h-3" />
                                                <span>命令</span>
                                              </button>
                                            </>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => void handleDeleteNode(n.id, n.name)}
                                            className="p-1.5 rounded-lg cursor-pointer hover:bg-white/10"
                                            style={{ color: 'var(--fg-error)' }}
                                            title="删除节点"
                                          >
                                            <Trash2 className="w-4 h-4" />
                                          </button>
                                        </div>
                                      </div>
                                    )}
                                  </SortableNodeManageRow>
                                );
                              })}
                            </div>
                          </SortableContext>
                        </DndContext>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer Bar */}
        <footer
          className="px-6 py-3 flex items-center justify-between gap-4 text-[12px] shrink-0"
          style={{
            borderTop: '1px solid var(--fg-divider)',
            color: 'var(--fg-text-secondary)',
          }}
        >
          <div className="flex items-center gap-2">
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: connected ? 'var(--fg-status-online)' : 'var(--fg-tertiary)' }}
            />
            <span>{connected ? 'WebSocket 实时流 · 历史归档 1 年' : 'WebSocket 重连中...'}</span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setSelectedNodeId(null);
                setManageMode((v) => !v);
              }}
              className="fg-glass-nested px-3.5 py-1 rounded-full text-[12px] font-medium cursor-pointer"
              style={{ color: 'var(--fg-primary)' }}
            >
              {manageMode ? '返回监控视图' : '管理与排序节点'}
            </button>
            <span className="fg-mono text-[11px] hidden sm:inline" style={{ color: 'var(--fg-text-muted)' }}>
              Esc 关闭
            </span>
          </div>
        </footer>
      </section>
    </div>
  );
}

export default TelemetryModal;
