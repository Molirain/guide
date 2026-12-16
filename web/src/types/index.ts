export type ThemeMode = 'light' | 'dark' | 'system';
export type WallpaperMode = 'bing' | 'custom' | 'url';
export type SuggestionProvider = 'bing' | 'baidu';

export interface SearchEngine {
  id: string;
  name: string;
  url_template: string;
  icon?: string;
}

export interface SearchBang {
  prefix: string;
  name: string;
  url_template: string;
}

export interface WallpaperConfig {
  mode: WallpaperMode;
  bing_auto_rotate: boolean;
  selected_url: string;
  selected_id: string;
  blur: number; // 0 - 32 px
  dim: number; // 0 - 80 %
}

export interface CardConfig {
  icon_size: number; // 40 - 88 px
  border_radius: number; // 4 - 28 px
  show_site_name: boolean;
  columns: number; // 3 - 12
  grid_max_width?: number; // legacy px
  grid_max_width_pct: number; // 50 - 100 vw
  gap_x: number; // 8 - 96 px
  gap_y: number; // 8 - 80 px
}

export interface SearchConfig {
  default_engine: string;
  suggestion_provider: SuggestionProvider;
  show_suggestions: boolean;
  engines: SearchEngine[];
  bangs: SearchBang[];
}

export interface WeatherConfig {
  enabled: boolean;
  city: string;
  latitude: number;
  longitude: number;
  unit: 'C' | 'F';
}

export interface WidgetsConfig {
  show_clock: boolean;
  clock_24h: boolean;
  show_seconds: boolean;
  show_pomodoro: boolean;
  pomodoro_minutes: number;
  pomodoro_short_break: number;
  pomodoro_long_break: number;
  show_todo: boolean;
  show_planner: boolean;
  show_telemetry: boolean;
  show_countdown: boolean;
}

export interface AppConfig {
  site_title: string;
  theme: ThemeMode;
  wallpaper: WallpaperConfig;
  card: CardConfig;
  search: SearchConfig;
  weather: WeatherConfig;
  widgets: WidgetsConfig;
  favicon_allow_hosts: string[];
}

export interface Bookmark {
  id: string;
  parent_id: string | null;
  type: 'link' | 'folder';
  title: string;
  url: string;
  icon_type: 'auto' | 'direct' | 'url' | 'upload' | 'lucide' | 'text';
  icon_value: string;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

export interface BookmarkReorderItem {
  id: string;
  parent_id: string | null;
  sort_order: number;
}

export interface Todo {
  id: string;
  type: 'todo' | 'note';
  content: string;
  completed: boolean;
  pinned: boolean;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

export interface Countdown {
  id: string;
  title: string;
  target_date: string; // YYYY-MM-DD
  pinned: boolean;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

export type PlanCategory = 'exam' | 'homework' | 'task' | 'event';
export type PlanPriority = 'urgent' | 'high' | 'medium' | 'low';

export interface Plan {
  id: string;
  title: string;
  category: PlanCategory;
  priority: PlanPriority;
  due_date: string; // optional YYYY-MM-DD
  due_time: string; // optional HH:mm
  notes: string;
  completed: boolean;
  completed_at: number;
  created_at: number;
  updated_at: number;
}

export interface Wallpaper {
  id: string;
  filename: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  url: string;
  source?: 'upload' | 'bing_favorite';
  source_url?: string;
  created_at: number;
}

export interface BingWallpaper {
  url: string;
  uhd_url: string;
  title: string;
  copyright: string;
  start_date: string;
  end_date: string;
}

export interface ProbeNode {
  id: string;
  name: string;
  token?: string;
  group_name: string;
  region: string;
  os: string;
  sort_order?: number;
  status?: 'online' | 'offline';
  created_at: number;
  updated_at: number;
}

export interface NodeReorderItem {
  id: string;
  group_name?: string;
  sort_order: number;
}

export interface ExportBundle {
  version: number;
  exported_at: number;
  config: AppConfig;
  bookmarks: Bookmark[];
  todos: Todo[];
  countdowns: Countdown[];
  plans?: Plan[];
}

export interface AuthStatus {
  auth_required: boolean;
  authenticated: boolean;
  private_mode?: boolean;
  mode: 'password' | 'passwordless';
}

export interface BootstrapPayload {
  revision: number;
  auth_status: AuthStatus;
  config: AppConfig;
  bookmarks: Bookmark[];
  todos: Todo[];
  countdowns: Countdown[];
  plans?: Plan[];
  wallpapers: Wallpaper[];
  bing_wallpapers: BingWallpaper[];
  bing_has_more: boolean;
}

export interface DataSyncEvent {
  type: 'data_sync';
  revision: number;
  scope: string;
  timestamp: number;
}

export interface FaviconUpdatedEvent {
  type: 'favicon_updated';
  origin: string;
  timestamp: number;
}

export interface MetricReport {
  cpu_usage: number;
  cpu_cores?: number;
  mem_used: number;
  mem_total: number;
  disk_used: number;
  disk_total: number;
  net_in_speed: number;
  net_out_speed: number;
  net_total_in?: number;
  net_total_out?: number;
  load_1: number;
  uptime: number;
  latency_ms: number;
  os?: string;
  arch?: string;
  timestamp: number;
}

export interface UptimeBucket {
  ts: number;
  end_ts: number;
  online_pct: number; // -1 means no data collected in this slot
  avg_latency_ms: number;
  online_ticks: number;
  expected_ticks: number;
}

export interface TrafficSummary {
  today_in: number;
  today_out: number;
  month_in: number;
  month_out: number;
  total_in: number;
  total_out: number;
}

export interface MetricBucket {
  ts: number;
  cpu_avg: number;
  cpu_max: number;
  mem_avg: number;
  disk_pct: number;
  net_in_avg: number;
  net_out_avg: number;
  net_in_max: number;
  net_out_max: number;
  traffic_in_bytes: number;
  traffic_out_bytes: number;
  latency_avg: number;
  online_ticks: number;
  expected_ticks: number;
}

export type MetricsRange = 'realtime' | '1h' | '24h' | '7d' | '30d' | '1y';
export type UptimeRange = '24h' | '7d' | '30d' | '1y';

export interface NodeMetricsResponse {
  node_id: string;
  range: MetricsRange;
  uptime_range: UptimeRange;
  uptime_pct: number;
  traffic: TrafficSummary;
  uptime_buckets: UptimeBucket[];
  series: MetricBucket[];
}

export interface MetricHistoryPoint {
  cpu_usage: number;
  mem_percent: number;
  net_in_speed: number;
  net_out_speed: number;
  latency_ms: number;
  timestamp: number;
}

export interface NodeTelemetry {
  id: string;
  name: string;
  group_name: string;
  region: string;
  os: string;
  arch?: string;
  sort_order?: number;
  status: 'online' | 'offline';
  is_mock?: boolean;
  last_seen: number;
  latest: MetricReport | null;
  history: MetricHistoryPoint[];
  traffic_total_in: number;
  traffic_total_out: number;
  uptime_24h_pct: number;
  uptime_24h?: UptimeBucket[];
}

export interface TelemetrySummary {
  total_nodes: number;
  online_nodes: number;
  total_net_in_speed: number;
  total_net_out_speed: number;
}

export interface TelemetryBroadcast {
  type: string;
  timestamp: number;
  summary: TelemetrySummary;
  group_order?: string[];
  nodes: NodeTelemetry[];
}

export interface WeatherData {
  city: string;
  latitude: number;
  longitude: number;
  temperature: number;
  tempMax: number;
  tempMin: number;
  weatherCode: number;
  isDay: boolean;
  fetchedAt: number;
}

export const DEFAULT_APP_CONFIG: AppConfig = {
  site_title: 'FocusGuide — 个人极简起始页',
  theme: 'system',
  wallpaper: {
    mode: 'bing',
    bing_auto_rotate: true,
    selected_url: '',
    selected_id: '',
    blur: 0,
    dim: 32,
  },
  card: {
    icon_size: 64,
    border_radius: 16,
    show_site_name: true,
    columns: 6,
    grid_max_width: 1200,
    grid_max_width_pct: 94,
    gap_x: 28,
    gap_y: 26,
  },
  search: {
    default_engine: 'bing',
    suggestion_provider: 'bing',
    show_suggestions: true,
    engines: [
      { id: 'bing', name: 'Bing', url_template: 'https://www.bing.com/search?q=%s' },
      { id: 'google', name: 'Google', url_template: 'https://www.google.com/search?q=%s' },
    ],
    bangs: [
      { prefix: 'g', name: 'Google', url_template: 'https://www.google.com/search?q=%s' },
      { prefix: 'b', name: 'Bing', url_template: 'https://www.bing.com/search?q=%s' },
      { prefix: 'gh', name: 'GitHub', url_template: 'https://github.com/search?q=%s' },
      { prefix: 'bili', name: 'B站', url_template: 'https://search.bilibili.com/all?keyword=%s' },
      { prefix: 'zh', name: '知乎', url_template: 'https://www.zhihu.com/search?type=content&q=%s' },
    ],
  },
  weather: {
    enabled: true,
    city: '上海',
    latitude: 31.2304,
    longitude: 121.4737,
    unit: 'C',
  },
  widgets: {
    show_clock: true,
    clock_24h: true,
    show_seconds: false,
    show_pomodoro: true,
    pomodoro_minutes: 25,
    pomodoro_short_break: 5,
    pomodoro_long_break: 15,
    show_todo: true,
    show_planner: true,
    show_telemetry: true,
    show_countdown: true,
  },
  favicon_allow_hosts: [],
};
