package api

import (
	"context"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/auth"
	"focusguide/server/internal/config"
	"focusguide/server/internal/model"
	"focusguide/server/internal/service"
	"focusguide/server/internal/store"
	"focusguide/server/internal/telemetry"
	"focusguide/server/webembed"
)

// Dependencies bundles all services required to construct the HTTP router.
type Dependencies struct {
	Config    *config.Config
	Store     *store.Store
	Auth      *auth.Manager
	Bing      *service.BingService
	Favicon   *service.FaviconService
	Telemetry *telemetry.Hub
}

var defaultTrustedProxies = []string{
	"127.0.0.1/32",
	"::1/128",
	"10.0.0.0/8",
	"172.16.0.0/12",
	"192.168.0.0/16",
}

// NewRouter constructs the Gin engine with all /api/v1 routes, WebSockets, uploads, security middlewares,
// gzip compression, and embedded SPA fallback.
func NewRouter(deps Dependencies) *gin.Engine {
	r := gin.New()
	if len(deps.Config.TrustedProxies) > 0 {
		_ = r.SetTrustedProxies(deps.Config.TrustedProxies)
	} else {
		_ = r.SetTrustedProxies(defaultTrustedProxies)
	}

	r.Use(gin.Recovery())
	r.Use(gin.LoggerWithFormatter(redactedLogFormatter))
	r.Use(SecurityHeadersMiddleware())
	r.Use(CORSMiddleware(deps.Config.CORSOrigins))
	r.Use(GzipAPIMiddleware())

	privateMode := deps.Config.PrivateMode && deps.Auth.Required()

	onConfigSaved := func(saved model.AppConfig) {
		if deps.Favicon != nil {
			deps.Favicon.SetDynamicAllowedHosts(saved.FaviconAllowHosts)
		}
	}
	if deps.Store != nil && deps.Favicon != nil {
		if initialCfg, err := deps.Store.GetConfig(context.Background()); err == nil {
			deps.Favicon.SetDynamicAllowedHosts(initialCfg.FaviconAllowHosts)
		}
	}

	authH := NewAuthHandler(deps.Auth, deps.Config.PrivateMode)
	bootstrapH := NewBootstrapHandler(deps.Store, deps.Auth, deps.Bing, deps.Config.PrivateMode)
	configH := NewConfigHandler(deps.Store, onConfigSaved)
	bookmarksH := NewBookmarksHandler(deps.Store)
	todosH := NewTodosHandler(deps.Store)
	countdownsH := NewCountdownsHandler(deps.Store)
	plansH := NewPlansHandler(deps.Store)
	wallpaperH := NewWallpaperHandler(deps.Store, deps.Bing, deps.Config.WallpapersDir(), deps.Config.MaxUploadMB)
	faviconH := NewFaviconHandler(deps.Favicon)
	nodesH := NewNodesHandler(deps.Store, deps.Telemetry, deps.Config.CORSOrigins)

	if deps.Store != nil && deps.Telemetry != nil {
		deps.Store.SetOnRevisionChange(func(rev int64, scope string) {
			deps.Telemetry.BroadcastDataSync(rev, scope)
		})
	}

	adminGuard := RequireAdmin(deps.Auth)
	readGuard := func(c *gin.Context) { c.Next() }
	if privateMode {
		readGuard = adminGuard
	}

	// Static route for uploaded custom wallpapers.
	r.GET("/uploads/wallpapers/:filename", readGuard, wallpaperH.ServeFile)

	v1 := r.Group("/api/v1")
	{
		// Health & Auth
		v1.GET("/health", func(c *gin.Context) {
			ok(c, gin.H{
				"status":       "ok",
				"timestamp":    time.Now().Unix(),
				"auth_mode":    deps.Auth.Mode(),
				"private_mode": privateMode,
				"mock_nodes":   deps.Config.EnableMockNodes,
			})
		})
		v1.GET("/bootstrap", bootstrapH.Get)
		v1.GET("/auth/status", authH.Status)
		v1.POST("/auth/login", authH.Login)
		v1.POST("/auth/logout", authH.Logout)

		// Config & Backup
		v1.GET("/config", readGuard, configH.GetConfig)
		v1.PUT("/config", adminGuard, configH.UpdateConfig)
		v1.GET("/export", adminGuard, configH.Export)
		v1.POST("/import", adminGuard, configH.Import)

		// Bookmarks & Folder Reordering
		v1.GET("/bookmarks", readGuard, bookmarksH.List)
		v1.POST("/bookmarks", adminGuard, bookmarksH.Create)
		v1.PUT("/bookmarks/reorder", adminGuard, bookmarksH.Reorder)
		v1.PUT("/bookmarks/:id", adminGuard, bookmarksH.Update)
		v1.DELETE("/bookmarks/:id", adminGuard, bookmarksH.Delete)

		// Todos & Scratchpad Notes
		v1.GET("/todos", readGuard, todosH.List)
		v1.POST("/todos", adminGuard, todosH.Create)
		v1.PUT("/todos/:id", adminGuard, todosH.Update)
		v1.DELETE("/todos/:id", adminGuard, todosH.Delete)

		// Countdowns
		v1.GET("/countdowns", readGuard, countdownsH.List)
		v1.POST("/countdowns", adminGuard, countdownsH.Create)
		v1.PUT("/countdowns/:id", adminGuard, countdownsH.Update)
		v1.DELETE("/countdowns/:id", adminGuard, countdownsH.Delete)

		// Planner Events (Exams / Homework / Deadlines / Tasks)
		v1.GET("/plans", readGuard, plansH.List)
		v1.POST("/plans", adminGuard, plansH.Create)
		v1.DELETE("/plans/completed", adminGuard, plansH.ClearCompleted)
		v1.PUT("/plans/:id", adminGuard, plansH.Update)
		v1.DELETE("/plans/:id", adminGuard, plansH.Delete)

		// Wallpapers & Bing Daily Proxy
		v1.GET("/bing/wallpapers", readGuard, wallpaperH.ListBing)
		v1.GET("/wallpapers", readGuard, wallpaperH.ListLocal)
		v1.POST("/wallpapers/upload", adminGuard, wallpaperH.Upload)
		v1.POST("/wallpapers/favorite-bing", adminGuard, wallpaperH.FavoriteBing)
		v1.DELETE("/wallpapers/:id", adminGuard, wallpaperH.Delete)

		// Favicon Fetch, Refresh, Purge, Missing Check & Browser-Assisted Disk Cache
		v1.GET("/favicon", readGuard, faviconH.Get)
		v1.POST("/favicon/refresh", adminGuard, faviconH.Refresh)
		v1.DELETE("/favicon/cache", adminGuard, faviconH.PurgeCache)
		v1.POST("/favicon/check", readGuard, faviconH.CheckMissing)
		v1.POST("/favicon/cache", adminGuard, faviconH.CacheFromClient)

		// Server Probe Nodes CRUD (protected when ADMIN_PASSWORD is set)
		nodes := v1.Group("/nodes", adminGuard)
		{
			nodes.GET("", nodesH.List)
			nodes.POST("", nodesH.Create)
			nodes.PUT("/reorder", nodesH.Reorder)
			nodes.PUT("/:id", nodesH.Update)
			nodes.DELETE("/:id", nodesH.Delete)
		}

		// Agent Telemetry Ingestion (authenticated via per-node token)
		v1.POST("/agent/report", nodesH.AgentReport)
		v1.GET("/agent/ws", nodesH.AgentWS)

		// Frontend Telemetry Subscription (WebSocket + HTTP Snapshot + Historical Detail Metrics)
		v1.GET("/ws/telemetry", readGuard, nodesH.TelemetryWS)
		v1.GET("/telemetry/snapshot", readGuard, nodesH.Snapshot)
		v1.GET("/telemetry/nodes/:id/metrics", readGuard, nodesH.NodeMetrics)
	}

	// Embedded SPA static hosting with startup pre-compressed Gzip & ETag caching.
	webembed.RegisterStaticHandler(r)

	return r
}

func redactedLogFormatter(param gin.LogFormatterParams) string {
	path := redactQueryTokens(param.Path)
	return fmt.Sprintf("[GIN] %s | %3d | %13v | %15s | %-7s %q\n%s",
		param.TimeStamp.Format("2006/01/02 - 15:04:05"),
		param.StatusCode,
		param.Latency,
		param.ClientIP,
		param.Method,
		path,
		param.ErrorMessage,
	)
}

func redactQueryTokens(rawPath string) string {
	idx := strings.IndexByte(rawPath, '?')
	if idx < 0 {
		return rawPath
	}
	base := rawPath[:idx]
	queryStr := rawPath[idx+1:]
	if !strings.Contains(strings.ToLower(queryStr), "token=") {
		return rawPath
	}
	values, err := url.ParseQuery(queryStr)
	if err != nil {
		return base + "?[redacted]"
	}
	for k := range values {
		if strings.EqualFold(k, "token") || strings.EqualFold(k, "password") {
			values.Set(k, "***")
		}
	}
	return base + "?" + values.Encode()
}
