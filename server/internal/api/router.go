package api

import (
	"time"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/auth"
	"focusguide/server/internal/config"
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

// NewRouter constructs the Gin engine with all /api/v1 routes, WebSockets, uploads, and embedded SPA fallback.
func NewRouter(deps Dependencies) *gin.Engine {
	r := gin.New()
	r.Use(gin.Recovery())
	r.Use(gin.Logger())
	r.Use(CORSMiddleware(deps.Config.CORSOrigins))

	authH := NewAuthHandler(deps.Auth)
	bootstrapH := NewBootstrapHandler(deps.Store, deps.Auth, deps.Bing)
	configH := NewConfigHandler(deps.Store)
	bookmarksH := NewBookmarksHandler(deps.Store)
	todosH := NewTodosHandler(deps.Store)
	countdownsH := NewCountdownsHandler(deps.Store)
	wallpaperH := NewWallpaperHandler(deps.Store, deps.Bing, deps.Config.WallpapersDir(), deps.Config.MaxUploadMB)
	faviconH := NewFaviconHandler(deps.Favicon)
	nodesH := NewNodesHandler(deps.Store, deps.Telemetry)

	if deps.Store != nil && deps.Telemetry != nil {
		deps.Store.SetOnRevisionChange(func(rev int64, scope string) {
			deps.Telemetry.BroadcastDataSync(rev, scope)
		})
	}

	adminGuard := RequireAdmin(deps.Auth)

	// Static route for uploaded custom wallpapers.
	r.GET("/uploads/wallpapers/:filename", wallpaperH.ServeFile)

	v1 := r.Group("/api/v1")
	{
		// Health & Auth
		v1.GET("/health", func(c *gin.Context) {
			ok(c, gin.H{
				"status":     "ok",
				"timestamp":  time.Now().Unix(),
				"auth_mode":  deps.Auth.Mode(),
				"mock_nodes": deps.Config.EnableMockNodes,
			})
		})
		v1.GET("/bootstrap", bootstrapH.Get)
		v1.GET("/auth/status", authH.Status)
		v1.POST("/auth/login", authH.Login)
		v1.POST("/auth/logout", authH.Logout)

		// Config & Backup
		v1.GET("/config", configH.GetConfig)
		v1.PUT("/config", adminGuard, configH.UpdateConfig)
		v1.GET("/export", adminGuard, configH.Export)
		v1.POST("/import", adminGuard, configH.Import)

		// Bookmarks & Folder Reordering
		v1.GET("/bookmarks", bookmarksH.List)
		v1.POST("/bookmarks", adminGuard, bookmarksH.Create)
		v1.PUT("/bookmarks/reorder", adminGuard, bookmarksH.Reorder)
		v1.PUT("/bookmarks/:id", adminGuard, bookmarksH.Update)
		v1.DELETE("/bookmarks/:id", adminGuard, bookmarksH.Delete)

		// Todos & Scratchpad Notes
		v1.GET("/todos", todosH.List)
		v1.POST("/todos", adminGuard, todosH.Create)
		v1.PUT("/todos/:id", adminGuard, todosH.Update)
		v1.DELETE("/todos/:id", adminGuard, todosH.Delete)

		// Countdowns
		v1.GET("/countdowns", countdownsH.List)
		v1.POST("/countdowns", adminGuard, countdownsH.Create)
		v1.PUT("/countdowns/:id", adminGuard, countdownsH.Update)
		v1.DELETE("/countdowns/:id", adminGuard, countdownsH.Delete)

		// Wallpapers & Bing Daily Proxy
		v1.GET("/bing/wallpapers", wallpaperH.ListBing)
		v1.GET("/wallpapers", wallpaperH.ListLocal)
		v1.POST("/wallpapers/upload", adminGuard, wallpaperH.Upload)
		v1.POST("/wallpapers/favorite-bing", adminGuard, wallpaperH.FavoriteBing)
		v1.DELETE("/wallpapers/:id", adminGuard, wallpaperH.Delete)

		// Favicon Fetch, Refresh, Missing Check & Browser-Assisted Permanent Disk Cache
		v1.GET("/favicon", faviconH.Get)
		v1.POST("/favicon/refresh", adminGuard, faviconH.Refresh)
		v1.POST("/favicon/check", faviconH.CheckMissing)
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
		v1.GET("/ws/telemetry", nodesH.TelemetryWS)
		v1.GET("/telemetry/snapshot", nodesH.Snapshot)
		v1.GET("/telemetry/nodes/:id/metrics", nodesH.NodeMetrics)
	}

	// Embedded SPA static hosting placeholder + fallback.
	webembed.RegisterStaticHandler(r)

	return r
}
