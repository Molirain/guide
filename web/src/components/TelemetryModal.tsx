import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Plus,
  RefreshCw,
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
import { REGION_PRESETS, RegionFlag } from '@/lib/regionFlag';
import type { MetricHistoryPoint, NodeTelemetry, ProbeNode } from '@/types';

function Sparkline({ history, offline }: { history: MetricHistoryPoint[]; offline: boolean }) {
  const width = 220;
  const height = 34;

  const { linePoints, areaPoints } = useMemo(() => {
    if (!history.length) return { linePoints: '', areaPoints: '' };
    const pts = history.slice(-40);
    const step = pts.length > 1 ? width / (pts.length - 1) : width;
    const coords = pts.map((p, idx) => {
      const x = Number((idx * step).toFixed(1));
      const clamped = Math.max(0, Math.min(100, p.cpu_usage));
      const y = Number((height - 3 - (clamped / 100) * (height - 6)).toFixed(1));
      return `${x},${y}`;
    });
    const line = coords.join(' ');
    const area = `0,${height} ${line} ${width},${height}`;
    return { linePoints: line, areaPoints: area };
  }, [history]);

  if (!linePoints) {
    return (
      <div
        className="h-[34px] rounded-lg flex items-center justify-center text-[11px]"
        style={{ backgroundColor: 'var(--fg-track-bg)', color: 'var(--fg-text-muted)' }}
      >
        暂无历史采样
      </div>
    );
  }

  const strokeColor = offline ? 'var(--fg-text-muted)' : 'var(--fg-primary)';

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="w-full h-[34px] rounded-md overflow-hidden"
      aria-label="CPU 负载趋势折线"
    >
      <polygon points={areaPoints} fill={strokeColor} fillOpacity={offline ? 0.06 : 0.14} />
      <polyline
        fill="none"
        stroke={strokeColor}
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={linePoints}
      />
    </svg>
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
      <div className="h-1.5 w-full rounded-full overflow-hidden" style={{ backgroundColor: 'var(--fg-track-bg)' }}>
        {pct !== null && (
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{ width: `${pct}%`, backgroundColor: barColor, opacity: offline ? 0.5 : 1 }}
          />
        )}
      </div>
    </div>
  );
}

function NodeCard({ node }: { node: NodeTelemetry }) {
  const offline = node.status !== 'online';
  const latest = node.latest;
  const memPct = latest && latest.mem_total > 0 ? (latest.mem_used / latest.mem_total) * 100 : null;
  const diskPct = latest && latest.disk_total > 0 ? (latest.disk_used / latest.disk_total) * 100 : null;

  return (
    <article
      className="fg-glass-nested rounded-2xl p-4 sm:p-5 flex flex-col gap-3.5 transition-opacity"
      style={{ opacity: offline ? 0.68 : 1 }}
    >
      {/* Card Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: offline ? 'var(--fg-text-muted)' : 'var(--fg-status-online)' }}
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
            >
              <RegionFlag region={node.region} />
              <span>{node.region}</span>
            </span>
          )}
          {node.os && (
            <span
              className="px-2 py-0.5 rounded-full text-[11px] hidden sm:inline"
              style={{
                backgroundColor: 'var(--fg-track-bg)',
                color: 'var(--fg-text-secondary)',
              }}
            >
              {node.os}
            </span>
          )}
        </div>
      </div>

      {/* Resource Progress Bars */}
      <div className="space-y-2.5">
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

      {/* Mini SVG CPU Load Trend Sparkline */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--fg-text-muted)' }}>
          <span>CPU 趋势（近 {node.history.length} 次采样）</span>
          {latest && !offline && <span className="fg-mono">Load1 {latest.load_1.toFixed(2)}</span>}
        </div>
        <Sparkline history={node.history} offline={offline} />
      </div>

      {/* Telemetry Footer Row */}
      <div
        className="pt-2.5 flex items-center justify-between gap-2 fg-mono text-[11px]"
        style={{
          borderTop: '1px solid var(--fg-divider)',
          color: offline ? 'var(--fg-text-muted)' : 'var(--fg-text-secondary)',
        }}
      >
        <span>↑ {formatSpeedFull(latest?.net_out_speed ?? 0)}</span>
        <span>↓ {formatSpeedFull(latest?.net_in_speed ?? 0)}</span>
        <span>{offline || !latest ? '延迟 --' : `${Math.round(latest.latency_ms)} ms`}</span>
        <span>{offline ? formatLastSeenAgo(node.last_seen) : `在线 ${formatUptime(latest?.uptime ?? 0)}`}</span>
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

  const [filter, setFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [manageMode, setManageMode] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Node CRUD state
  const [registeredNodes, setRegisteredNodes] = useState<ProbeNode[]>([]);
  const [loadingNodes, setLoadingNodes] = useState(false);
  const [newName, setNewName] = useState('');
  const [newGroup, setNewGroup] = useState('Production');
  const [newRegion, setNewRegion] = useState('JP 东京');
  const [newOS, setNewOS] = useState('Debian 12');
  const [justCreatedNode, setJustCreatedNode] = useState<ProbeNode | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadRegisteredNodes = async () => {
    setLoadingNodes(true);
    try {
      const list = await api.listNodes();
      setRegisteredNodes(list);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthModalOpen(true);
        showToast('管理探针节点需要先验证管理员密码', 'error');
        setManageMode(false);
      } else {
        showToast('加载节点列表失败', 'error');
      }
    } finally {
      setLoadingNodes(false);
    }
  };

  useEffect(() => {
    if (open && manageMode) {
      void loadRegisteredNodes();
    }
  }, [open, manageMode]);

  if (!open) return null;

  const nodes = telemetry?.nodes || [];
  const filteredNodes = nodes.filter((n) => (filter === 'all' ? true : n.status === filter));

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      const snap = await api.getTelemetrySnapshot();
      setTelemetry(snap);
    } finally {
      window.setTimeout(() => setRefreshing(false), 350);
    }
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
      await loadRegisteredNodes();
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

  const handleDeleteNode = async (id: string, name: string) => {
    try {
      await api.deleteNode(id);
      setRegisteredNodes((prev) => prev.filter((n) => n.id !== id));
      if (justCreatedNode?.id === id) setJustCreatedNode(null);
      const snap = await api.getTelemetrySnapshot().catch(() => null);
      if (snap) setTelemetry(snap);
      showToast(`已删除节点「${name}」`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除节点失败', 'error');
    }
  };

  const buildDeploySnippet = (token: string) => {
    const base = window.location.origin;
    return `focusguide-agent --server ${base} --token ${token} --interval 2s\n# 如服务端开启 mTLS，追加参数：--client-cert /etc/focusguide/client.crt --client-key /etc/focusguide/client.key`;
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
        className="fg-glass-telemetry fg-animate-modal w-full max-w-[1040px] max-h-[86vh] rounded-3xl overflow-hidden flex flex-col"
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
            {!manageMode && (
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
                    onClick={() => setFilter(k)}
                    className="px-3 py-1 rounded-full font-medium cursor-pointer transition-colors"
                    style={
                      filter === k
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

        {/* Body: Live Grid OR Node Management View */}
        <div className="p-6 overflow-y-auto fg-scroll flex-1">
          {!manageMode ? (
            filteredNodes.length === 0 ? (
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
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredNodes.map((node) => (
                  <NodeCard key={node.id} node={node} />
                ))}
              </div>
            )
          ) : (
            <div className="space-y-5">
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
                      placeholder="地区（如 JP 东京 / HK 香港）"
                      className="w-full rounded-lg pl-9 pr-3 py-2 text-[13px] outline-none"
                      style={{
                        backgroundColor: 'var(--fg-glass-base-bg)',
                        border: '1px solid var(--fg-border-subtle)',
                        color: 'var(--fg-text-strong)',
                      }}
                    />
                    <datalist id="fg-region-presets">
                      {REGION_PRESETS.map((r) => (
                        <option key={r} value={r} />
                      ))}
                    </datalist>
                  </div>
                  <input
                    type="text"
                    value={newOS}
                    onChange={(e) => setNewOS(e.target.value)}
                    placeholder="系统（如 Debian 12）"
                    className="rounded-lg px-3 py-2 text-[13px] outline-none"
                    style={{
                      backgroundColor: 'var(--fg-glass-base-bg)',
                      border: '1px solid var(--fg-border-subtle)',
                      color: 'var(--fg-text-strong)',
                    }}
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void handleCreateNode()}
                    className="px-4 py-1.5 rounded-lg text-[13px] font-medium flex items-center gap-1.5 cursor-pointer"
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

              {/* Newly Created Node Deploy Command */}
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
                      <span>已创建节点「{justCreatedNode.name}」— 复制探针启动命令或 Token</span>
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

              {/* Registered Real Nodes Table */}
              <div className="space-y-2">
                <div className="text-[12px] font-medium" style={{ color: 'var(--fg-text-secondary)' }}>
                  已注册节点（{registeredNodes.length}）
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
                  <div className="space-y-2">
                    {registeredNodes.map((n) => (
                      <div
                        key={n.id}
                        className="fg-glass-nested rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{
                                backgroundColor: n.status === 'online' ? 'var(--fg-status-online)' : 'var(--fg-text-muted)',
                              }}
                            />
                            <span className="text-[14px] font-medium truncate" style={{ color: 'var(--fg-text-strong)' }}>
                              {n.name}
                            </span>
                            <span className="text-[11px] inline-flex items-center gap-1.5" style={{ color: 'var(--fg-text-muted)' }}>
                              <span>{n.group_name} ·</span>
                              {n.region && <RegionFlag region={n.region} className="w-[15px] h-[10px]" />}
                              <span>{n.region || '--'} · {n.os || '--'}</span>
                            </span>
                          </div>
                          {n.token && (
                            <div className="fg-mono text-[11px] mt-1 truncate" style={{ color: 'var(--fg-text-secondary)' }}>
                              Token: {n.token}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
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
                                <span>上报命令</span>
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
            <span>{connected ? 'WebSocket 实时流 · 每 2s 推送' : 'WebSocket 重连中...'}</span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setManageMode((v) => !v)}
              className="fg-glass-nested px-3.5 py-1 rounded-full text-[12px] font-medium cursor-pointer"
              style={{ color: 'var(--fg-primary)' }}
            >
              {manageMode ? '返回监控视图' : '管理探针节点'}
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
