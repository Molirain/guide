package model

// AppConfig represents global appearance and feature settings stored as JSON in the settings table.
type AppConfig struct {
	SiteTitle         string          `json:"site_title"`
	Theme             string          `json:"theme"` // "light" | "dark" | "system"
	Wallpaper         WallpaperConfig `json:"wallpaper"`
	Card              CardConfig      `json:"card"`
	Search            SearchConfig    `json:"search"`
	Weather           WeatherConfig   `json:"weather"`
	Widgets           WidgetsConfig   `json:"widgets"`
	FaviconAllowHosts []string        `json:"favicon_allow_hosts"`
}

type WallpaperConfig struct {
	Mode           string `json:"mode"` // "bing" | "custom" | "url"
	BingAutoRotate bool   `json:"bing_auto_rotate"`
	SelectedURL    string `json:"selected_url"`
	SelectedID     string `json:"selected_id"`
	Blur           int    `json:"blur"` // 0 - 32 px
	Dim            int    `json:"dim"`  // 0 - 80 %
}

type CardConfig struct {
	IconSize        int  `json:"icon_size"`          // 40 - 88 px
	BorderRadius    int  `json:"border_radius"`      // 4 - 28 px
	ShowSiteName    bool `json:"show_site_name"`
	Columns         int  `json:"columns"`            // 3 - 12
	GridMaxWidth    int  `json:"grid_max_width"`     // legacy px field (kept for compatibility)
	GridMaxWidthPct int  `json:"grid_max_width_pct"` // 50 - 100 vw
	GapX            int  `json:"gap_x"`              // 8 - 96 px
	GapY            int  `json:"gap_y"`              // 8 - 80 px
}

type SearchConfig struct {
	DefaultEngine      string         `json:"default_engine"`
	SuggestionProvider string         `json:"suggestion_provider"` // "bing" | "baidu"
	ShowSuggestions    bool           `json:"show_suggestions"`
	Engines            []SearchEngine `json:"engines"`
	Bangs              []SearchBang   `json:"bangs"`
}

type SearchEngine struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	URLTemplate string `json:"url_template"`
	Icon        string `json:"icon,omitempty"`
}

type SearchBang struct {
	Prefix      string `json:"prefix"`
	Name        string `json:"name"`
	URLTemplate string `json:"url_template"`
}

type WeatherConfig struct {
	Enabled   bool    `json:"enabled"`
	City      string  `json:"city"`
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
	Unit      string  `json:"unit"` // "C" | "F"
}

type WidgetsConfig struct {
	ShowClock          bool `json:"show_clock"`
	Clock24h           bool `json:"clock_24h"`
	ShowSeconds        bool `json:"show_seconds"`
	ShowPomodoro       bool `json:"show_pomodoro"`
	PomodoroMinutes    int  `json:"pomodoro_minutes"`
	PomodoroShortBreak int  `json:"pomodoro_short_break"`
	PomodoroLongBreak  int  `json:"pomodoro_long_break"`
	ShowTodo           bool `json:"show_todo"`
	ShowPlanner        bool `json:"show_planner"`
	ShowTelemetry      bool `json:"show_telemetry"`
	ShowCountdown      bool `json:"show_countdown"`
}

// DefaultAppConfig returns sensible defaults calibrated to FocusGuide DESIGN.md.
func DefaultAppConfig() AppConfig {
	return AppConfig{
		SiteTitle: "FocusGuide — 个人极简起始页",
		Theme:     "system",
		Wallpaper: WallpaperConfig{
			Mode:           "bing",
			BingAutoRotate: true,
			SelectedURL:    "",
			SelectedID:     "",
			Blur:           0,
			Dim:            32,
		},
		Card: CardConfig{
			IconSize:        64,
			BorderRadius:    16,
			ShowSiteName:    true,
			Columns:         6,
			GridMaxWidth:    1200,
			GridMaxWidthPct: 94,
			GapX:            28,
			GapY:            26,
		},
		Search: SearchConfig{
			DefaultEngine:      "bing",
			SuggestionProvider: "bing",
			ShowSuggestions:    true,
			Engines: []SearchEngine{
				{ID: "bing", Name: "Bing", URLTemplate: "https://www.bing.com/search?q=%s"},
				{ID: "google", Name: "Google", URLTemplate: "https://www.google.com/search?q=%s"},
			},
			Bangs: []SearchBang{
				{Prefix: "g", Name: "Google", URLTemplate: "https://www.google.com/search?q=%s"},
				{Prefix: "b", Name: "Bing", URLTemplate: "https://www.bing.com/search?q=%s"},
				{Prefix: "gh", Name: "GitHub", URLTemplate: "https://github.com/search?q=%s"},
				{Prefix: "bili", Name: "B站", URLTemplate: "https://search.bilibili.com/all?keyword=%s"},
				{Prefix: "zh", Name: "知乎", URLTemplate: "https://www.zhihu.com/search?type=content&q=%s"},
			},
		},
		Weather: WeatherConfig{
			Enabled:   true,
			City:      "上海",
			Latitude:  31.2304,
			Longitude: 121.4737,
			Unit:      "C",
		},
		Widgets: WidgetsConfig{
			ShowClock:          true,
			Clock24h:           true,
			ShowSeconds:        false,
			ShowPomodoro:       true,
			PomodoroMinutes:    25,
			PomodoroShortBreak: 5,
			PomodoroLongBreak:  15,
			ShowTodo:           true,
			ShowPlanner:        true,
			ShowTelemetry:      true,
			ShowCountdown:      true,
		},
		FaviconAllowHosts: []string{},
	}
}

// Bookmark represents either a website link or a folder container.
type Bookmark struct {
	ID        string  `json:"id"`
	ParentID  *string `json:"parent_id"`
	Type      string  `json:"type"` // "link" | "folder"
	Title     string  `json:"title"`
	URL       string  `json:"url"`
	IconType  string  `json:"icon_type"` // "auto" | "url" | "upload" | "lucide" | "text"
	IconValue string  `json:"icon_value"`
	SortOrder int     `json:"sort_order"`
	CreatedAt int64   `json:"created_at"`
	UpdatedAt int64   `json:"updated_at"`
}

// BookmarkReorderItem describes a target parent and position in a batch reorder request.
type BookmarkReorderItem struct {
	ID        string  `json:"id"`
	ParentID  *string `json:"parent_id"`
	SortOrder int     `json:"sort_order"`
}

// Todo represents a checkable task item or a plain-text scratchpad note.
type Todo struct {
	ID        string `json:"id"`
	Type      string `json:"type"` // "todo" | "note"
	Content   string `json:"content"`
	Completed bool   `json:"completed"`
	Pinned    bool   `json:"pinned"`
	SortOrder int    `json:"sort_order"`
	CreatedAt int64  `json:"created_at"`
	UpdatedAt int64  `json:"updated_at"`
}

// Countdown represents a target date countdown widget item.
type Countdown struct {
	ID         string `json:"id"`
	Title      string `json:"title"`
	TargetDate string `json:"target_date"` // YYYY-MM-DD
	Pinned     bool   `json:"pinned"`
	SortOrder  int    `json:"sort_order"`
	CreatedAt  int64  `json:"created_at"`
	UpdatedAt  int64  `json:"updated_at"`
}

// Plan represents a prioritized scheduled event, exam, homework, or deadline in the Planner Dock.
type Plan struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Category    string `json:"category"`     // "exam" | "homework" | "task" | "event"
	Priority    string `json:"priority"`     // "urgent" | "high" | "medium" | "low"
	DueDate     string `json:"due_date"`     // optional YYYY-MM-DD
	DueTime     string `json:"due_time"`     // optional HH:mm (requires due_date)
	Notes       string `json:"notes"`        // optional multi-line notes
	Completed   bool   `json:"completed"`
	CompletedAt int64  `json:"completed_at"` // unix seconds when completed (0 if pending)
	CreatedAt   int64  `json:"created_at"`
	UpdatedAt   int64  `json:"updated_at"`
}

// Wallpaper represents metadata for a locally stored wallpaper image (user upload or favorited Bing wallpaper).
type Wallpaper struct {
	ID           string `json:"id"`
	Filename     string `json:"filename"`
	OriginalName string `json:"original_name"`
	MimeType     string `json:"mime_type"`
	SizeBytes    int64  `json:"size_bytes"`
	URL          string `json:"url"`
	Source       string `json:"source"`               // "upload" | "bing_favorite"
	SourceURL    string `json:"source_url,omitempty"` // Original Bing image URL for deduplication
	CreatedAt    int64  `json:"created_at"`
}

// BingWallpaper represents a single daily wallpaper fetched from Bing HPImageArchive.
type BingWallpaper struct {
	URL       string `json:"url"`
	UHDURL    string `json:"uhd_url"`
	Title     string `json:"title"`
	Copyright string `json:"copyright"`
	StartDate string `json:"start_date"`
	EndDate   string `json:"end_date"`
}

// Node represents a registered server monitoring probe node.
type Node struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Token     string `json:"token,omitempty"`
	GroupName string `json:"group_name"`
	Region    string `json:"region"`
	OS        string `json:"os"`
	SortOrder int    `json:"sort_order"`
	CreatedAt int64  `json:"created_at"`
	UpdatedAt int64  `json:"updated_at"`
}

// NodeReorderItem describes a node's updated group and sort order.
type NodeReorderItem struct {
	ID        string `json:"id"`
	GroupName string `json:"group_name,omitempty"`
	SortOrder int    `json:"sort_order"`
}

// ExportBundle is the full portable backup JSON schema for /export and /import.
type ExportBundle struct {
	Version    int         `json:"version"`
	ExportedAt int64       `json:"exported_at"`
	Config     AppConfig   `json:"config"`
	Bookmarks  []Bookmark  `json:"bookmarks"`
	Todos      []Todo      `json:"todos"`
	Countdowns []Countdown `json:"countdowns"`
	Plans      []Plan      `json:"plans"`
}

// MetricReport is the telemetry payload submitted by a server probe agent.
type MetricReport struct {
	CPUUsage    float64 `json:"cpu_usage"`
	CPUCores    int     `json:"cpu_cores,omitempty"`
	MemUsed     uint64  `json:"mem_used"`
	MemTotal    uint64  `json:"mem_total"`
	DiskUsed    uint64  `json:"disk_used"`
	DiskTotal   uint64  `json:"disk_total"`
	NetInSpeed  uint64  `json:"net_in_speed"`  // bytes/s
	NetOutSpeed uint64  `json:"net_out_speed"` // bytes/s
	NetTotalIn  uint64  `json:"net_total_in,omitempty"`
	NetTotalOut uint64  `json:"net_total_out,omitempty"`
	Load1       float64 `json:"load_1"`
	Uptime      uint64  `json:"uptime"`     // seconds
	LatencyMs   float64 `json:"latency_ms"` // milliseconds
	OS          string  `json:"os,omitempty"`
	Arch        string  `json:"arch,omitempty"`
	Timestamp   int64   `json:"timestamp"` // unix seconds
}

// UptimeBucket represents one time slot in the red/amber/green uptime status bar.
type UptimeBucket struct {
	TS            int64   `json:"ts"`
	EndTS         int64   `json:"end_ts"`
	OnlinePct     float64 `json:"online_pct"` // -1 when no monitoring samples exist for this slot
	AvgLatencyMs  float64 `json:"avg_latency_ms"`
	OnlineTicks   int     `json:"online_ticks"`
	ExpectedTicks int     `json:"expected_ticks"`
}

// TrafficSummary aggregates accumulated RX/TX bytes across today, current month, and 1-year total.
type TrafficSummary struct {
	TodayIn  uint64 `json:"today_in"`
	TodayOut uint64 `json:"today_out"`
	MonthIn  uint64 `json:"month_in"`
	MonthOut uint64 `json:"month_out"`
	TotalIn  uint64 `json:"total_in"`
	TotalOut uint64 `json:"total_out"`
}

// MetricBucket is a persisted downsampled telemetry sample (1-min or 1-hour resolution).
type MetricBucket struct {
	NodeID          string  `json:"node_id,omitempty"`
	TS              int64   `json:"ts"`
	CPUAvg          float64 `json:"cpu_avg"`
	CPUMax          float64 `json:"cpu_max"`
	MemAvg          float64 `json:"mem_avg"`
	DiskPct         float64 `json:"disk_pct"`
	NetInAvg        uint64  `json:"net_in_avg"`
	NetOutAvg       uint64  `json:"net_out_avg"`
	NetInMax        uint64  `json:"net_in_max"`
	NetOutMax       uint64  `json:"net_out_max"`
	TrafficInBytes  uint64  `json:"traffic_in_bytes"`
	TrafficOutBytes uint64  `json:"traffic_out_bytes"`
	LatencyAvg      float64 `json:"latency_avg"`
	OnlineTicks     int     `json:"online_ticks"`
	ExpectedTicks   int     `json:"expected_ticks"`
}

// NodeMetricsResponse is returned by GET /api/v1/telemetry/nodes/:id/metrics.
type NodeMetricsResponse struct {
	NodeID        string         `json:"node_id"`
	Range         string         `json:"range"`        // "realtime" | "1h" | "24h" | "7d" | "30d" | "1y"
	UptimeRange   string         `json:"uptime_range"` // "24h" | "7d" | "30d" | "1y"
	UptimePct     float64        `json:"uptime_pct"`   // -1 if no samples yet
	Traffic       TrafficSummary `json:"traffic"`
	UptimeBuckets []UptimeBucket `json:"uptime_buckets"`
	Series        []MetricBucket `json:"series"`
}

// MetricHistoryPoint is a compact historical point sent to frontend sparklines/charts.
type MetricHistoryPoint struct {
	CPUUsage    float64 `json:"cpu_usage"`
	MemPercent  float64 `json:"mem_percent"`
	NetInSpeed  uint64  `json:"net_in_speed"`
	NetOutSpeed uint64  `json:"net_out_speed"`
	LatencyMs   float64 `json:"latency_ms"`
	Timestamp   int64   `json:"timestamp"`
}

// NodeTelemetry represents a node's live status, latest sample, and recent ring-buffer history.
type NodeTelemetry struct {
	ID              string               `json:"id"`
	Name            string               `json:"name"`
	GroupName       string               `json:"group_name"`
	Region          string               `json:"region"`
	OS              string               `json:"os"`
	Arch            string               `json:"arch,omitempty"`
	SortOrder       int                  `json:"sort_order"`
	Status          string               `json:"status"` // "online" | "offline"
	IsMock          bool                 `json:"is_mock,omitempty"`
	LastSeen        int64                `json:"last_seen"`
	Latest          *MetricReport        `json:"latest"`
	History         []MetricHistoryPoint `json:"history"`
	TrafficTotalIn  uint64               `json:"traffic_total_in"`
	TrafficTotalOut uint64               `json:"traffic_total_out"`
	Uptime24hPct    float64              `json:"uptime_24h_pct"`
	Uptime24h       []UptimeBucket       `json:"uptime_24h,omitempty"`
}

// TelemetrySummary aggregates fleet-wide metrics for the top status bar capsule.
type TelemetrySummary struct {
	TotalNodes       int    `json:"total_nodes"`
	OnlineNodes      int    `json:"online_nodes"`
	TotalNetInSpeed  uint64 `json:"total_net_in_speed"`
	TotalNetOutSpeed uint64 `json:"total_net_out_speed"`
}

// TelemetryBroadcast is the envelope pushed every 2 seconds over /api/v1/ws/telemetry.
type TelemetryBroadcast struct {
	Type       string           `json:"type"`
	Timestamp  int64            `json:"timestamp"`
	Summary    TelemetrySummary `json:"summary"`
	GroupOrder []string         `json:"group_order,omitempty"`
	Nodes      []NodeTelemetry  `json:"nodes"`
}
