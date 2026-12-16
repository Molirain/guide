import type {
  AppConfig,
  AuthStatus,
  BingWallpaper,
  Bookmark,
  BookmarkReorderItem,
  BootstrapPayload,
  Countdown,
  ExportBundle,
  MetricsRange,
  NodeMetricsResponse,
  NodeReorderItem,
  Plan,
  ProbeNode,
  TelemetryBroadcast,
  Todo,
  UptimeRange,
  Wallpaper,
} from '@/types';

interface Envelope<T> {
  code: number;
  message: string;
  data: T;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

let bearerToken = '';

export function setApiToken(token: string) {
  bearerToken = token;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (bearerToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${bearerToken}`);
  }
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`/api/v1${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let parsed: Envelope<T> | null = null;
  try {
    parsed = text ? (JSON.parse(text) as Envelope<T>) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok || (parsed && parsed.code !== 0)) {
    throw new ApiError(res.status, parsed?.message || res.statusText || '请求失败');
  }

  return (parsed ? parsed.data : (undefined as unknown as T));
}

export const api = {
  // Single-request aggregated bootstrap with ETag / 304 Not Modified negotiation
  getBootstrap: async (
    etag?: string,
  ): Promise<{ notModified: true; etag: string } | { notModified: false; etag: string; data: BootstrapPayload }> => {
    const headers = new Headers();
    if (bearerToken) {
      headers.set('Authorization', `Bearer ${bearerToken}`);
    }
    if (etag) {
      headers.set('If-None-Match', etag);
    }

    const res = await fetch('/api/v1/bootstrap', {
      method: 'GET',
      headers,
      credentials: 'include',
      cache: 'no-cache',
    });

    const nextEtag = res.headers.get('ETag') || etag || '';
    if (res.status === 304) {
      return { notModified: true, etag: nextEtag };
    }

    const text = await res.text();
    let parsed: Envelope<BootstrapPayload> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Envelope<BootstrapPayload>) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok || !parsed || parsed.code !== 0) {
      throw new ApiError(res.status, parsed?.message || res.statusText || '同步失败');
    }
    return { notModified: false, etag: nextEtag, data: parsed.data };
  },

  // Auth
  getAuthStatus: () => request<AuthStatus>('/auth/status'),
  login: (password: string) =>
    request<{ token: string; expires_at: number; mode: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  logout: () => request<{ logged_out: boolean }>('/auth/logout', { method: 'POST' }),

  // Config & Backup
  getConfig: () => request<AppConfig>('/config'),
  updateConfig: (cfg: AppConfig) =>
    request<AppConfig>('/config', {
      method: 'PUT',
      body: JSON.stringify(cfg),
    }),
  exportAll: () => request<ExportBundle>('/export'),
  importAll: (bundle: ExportBundle) =>
    request<ExportBundle>('/import', {
      method: 'POST',
      body: JSON.stringify(bundle),
    }),

  // Bookmarks
  listBookmarks: () => request<Bookmark[]>('/bookmarks'),
  createBookmark: (payload: Partial<Bookmark>) =>
    request<Bookmark>('/bookmarks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateBookmark: (id: string, payload: Partial<Bookmark>) =>
    request<Bookmark>(`/bookmarks/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteBookmark: (id: string, deleteChildren = false) =>
    request<{ id: string; deleted: boolean }>(
      `/bookmarks/${encodeURIComponent(id)}${deleteChildren ? '?delete_children=true' : ''}`,
      { method: 'DELETE' },
    ),
  reorderBookmarks: (items: BookmarkReorderItem[]) =>
    request<Bookmark[]>('/bookmarks/reorder', {
      method: 'PUT',
      body: JSON.stringify({ items }),
    }),

  // Todos & Notes
  listTodos: () => request<Todo[]>('/todos'),
  createTodo: (payload: Partial<Todo>) =>
    request<Todo>('/todos', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateTodo: (id: string, payload: Partial<Todo>) =>
    request<Todo>(`/todos/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteTodo: (id: string) =>
    request<{ id: string; deleted: boolean }>(`/todos/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Countdowns
  listCountdowns: () => request<Countdown[]>('/countdowns'),
  createCountdown: (payload: Partial<Countdown>) =>
    request<Countdown>('/countdowns', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCountdown: (id: string, payload: Partial<Countdown>) =>
    request<Countdown>(`/countdowns/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteCountdown: (id: string) =>
    request<{ id: string; deleted: boolean }>(`/countdowns/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Planner Events
  listPlans: () => request<Plan[]>('/plans'),
  createPlan: (payload: Partial<Plan>) =>
    request<Plan>('/plans', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updatePlan: (id: string, payload: Partial<Plan>) =>
    request<Plan>(`/plans/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deletePlan: (id: string) =>
    request<{ id: string; deleted: boolean }>(`/plans/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  clearCompletedPlans: () =>
    request<{ deleted_count: number }>('/plans/completed', {
      method: 'DELETE',
    }),

  // Wallpapers
  listBingWallpapers: (refresh = false, more = false) => {
    const params = new URLSearchParams();
    if (refresh) params.set('refresh', 'true');
    if (more) params.set('more', 'true');
    const qs = params.toString();
    return request<{ cached_at: number; items: BingWallpaper[]; has_more?: boolean }>(
      `/bing/wallpapers${qs ? `?${qs}` : ''}`,
    );
  },
  listWallpapers: () => request<Wallpaper[]>('/wallpapers'),
  uploadWallpaper: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<Wallpaper>('/wallpapers/upload', {
      method: 'POST',
      body: form,
    });
  },
  favoriteBingWallpaper: (wp: BingWallpaper) =>
    request<Wallpaper>('/wallpapers/favorite-bing', {
      method: 'POST',
      body: JSON.stringify({
        url: wp.url,
        uhd_url: wp.uhd_url,
        title: wp.title,
        copyright: wp.copyright,
        start_date: wp.start_date,
      }),
    }),
  deleteWallpaper: (id: string) =>
    request<{ id: string; deleted: boolean }>(`/wallpapers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Favicons (server refresh, purge all, check missing/stale server cache + browser-assisted disk cache)
  refreshFavicon: (url: string) =>
    request<{ cached: boolean; source?: string; content_type?: string; size_bytes?: number }>('/favicon/refresh', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  clearFaviconCache: () =>
    request<{ cleared: boolean }>('/favicon/cache', {
      method: 'DELETE',
    }),
  checkMissingFavicons: (urls: string[]) =>
    request<{ missing_urls: string[] }>('/favicon/check', {
      method: 'POST',
      body: JSON.stringify({ urls }),
    }),
  uploadFaviconCache: (url: string, blob: Blob) => {
    const form = new FormData();
    form.append('url', url);
    form.append('file', blob, 'favicon');
    return request<{ cached: boolean; content_type: string; size_bytes: number }>('/favicon/cache', {
      method: 'POST',
      body: form,
    });
  },

  // Telemetry & Nodes
  listNodes: () => request<ProbeNode[]>('/nodes'),
  createNode: (payload: { name: string; group_name?: string; region?: string; os?: string }) =>
    request<ProbeNode>('/nodes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateNode: (
    id: string,
    payload: { name?: string; group_name?: string; region?: string; os?: string; rotate_token?: boolean },
  ) =>
    request<ProbeNode>(`/nodes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteNode: (id: string) =>
    request<{ id: string; deleted: boolean }>(`/nodes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  reorderNodes: (payload: { group_order?: string[]; nodes?: NodeReorderItem[] }) =>
    request<{ group_order: string[]; nodes: ProbeNode[] }>('/nodes/reorder', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getTelemetrySnapshot: () => request<TelemetryBroadcast>('/telemetry/snapshot'),
  getNodeMetrics: (id: string, range: MetricsRange = '24h', uptimeRange: UptimeRange = '24h') => {
    const qs = new URLSearchParams({ range, uptime_range: uptimeRange });
    return request<NodeMetricsResponse>(`/telemetry/nodes/${encodeURIComponent(id)}/metrics?${qs.toString()}`);
  },
};
