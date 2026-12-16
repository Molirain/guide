package api

import (
	"fmt"
	"net/http"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/auth"
	"focusguide/server/internal/model"
	"focusguide/server/internal/service"
	"focusguide/server/internal/store"
)

// BootstrapHandler serves a single aggregated startup payload with ETag / 304 Not Modified support.
type BootstrapHandler struct {
	store       *store.Store
	authMgr     *auth.Manager
	bing        *service.BingService
	privateMode bool
}

func NewBootstrapHandler(st *store.Store, authMgr *auth.Manager, bing *service.BingService, privateMode bool) *BootstrapHandler {
	return &BootstrapHandler{
		store:       st,
		authMgr:     authMgr,
		bing:        bing,
		privateMode: privateMode,
	}
}

func (h *BootstrapHandler) Get(c *gin.Context) {
	ctx := c.Request.Context()

	token := extractAuthToken(c)
	authRequired := h.authMgr.Required()
	authenticated := !authRequired || h.authMgr.Verify(token)
	authMode := h.authMgr.Mode()
	privateActive := h.privateMode && authRequired

	// In PRIVATE_MODE, never expose private bookmarks, todos, countdowns, or configs before login.
	if privateActive && !authenticated {
		c.Header("Cache-Control", "no-store")
		c.Header("Vary", "Authorization, Cookie")
		ok(c, gin.H{
			"revision": 0,
			"auth_status": gin.H{
				"auth_required": true,
				"authenticated": false,
				"private_mode":  true,
				"mode":          authMode,
			},
			"config":          model.DefaultAppConfig(),
			"bookmarks":       []model.Bookmark{},
			"todos":           []model.Todo{},
			"countdowns":      []model.Countdown{},
			"plans":           []model.Plan{},
			"wallpapers":      []model.Wallpaper{},
			"bing_wallpapers": []model.BingWallpaper{},
			"bing_has_more":   false,
		})
		return
	}

	rev := h.store.CurrentRevision()

	// Bing service caches in memory/disk for 6 hours; degrade gracefully if offline so bootstrap never fails.
	bingItems := make([]model.BingWallpaper, 0)
	bingHasMore := true
	bingHead := "none"
	if h.bing != nil {
		if items, _, hasMore, err := h.bing.GetWallpapersWithHistory(ctx, false, false); err == nil && len(items) > 0 {
			bingItems = items
			bingHasMore = hasMore
			bingHead = items[0].StartDate
		}
	}

	authFlag := 0
	if authenticated {
		authFlag = 1
	}
	privFlag := 0
	if privateActive {
		privFlag = 1
	}
	etag := fmt.Sprintf(`W/"fg-r%d-a%d-p%d-%s-b%s-%d"`, rev, authFlag, privFlag, authMode, bingHead, len(bingItems))

	c.Header("ETag", etag)
	c.Header("Cache-Control", "no-cache")
	c.Header("Vary", "Authorization, Cookie")

	if matchesETag(c.GetHeader("If-None-Match"), etag) {
		c.Status(http.StatusNotModified)
		return
	}

	cfg, err := h.store.GetConfig(ctx)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	bookmarks, err := h.store.ListBookmarks(ctx)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	todos, err := h.store.ListTodos(ctx)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	countdowns, err := h.store.ListCountdowns(ctx)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	plans, err := h.store.ListPlans(ctx)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	wallpapers, err := h.store.ListWallpapers(ctx)
	if err != nil {
		handleStoreErr(c, err)
		return
	}

	ok(c, gin.H{
		"revision": rev,
		"auth_status": gin.H{
			"auth_required": authRequired,
			"authenticated": authenticated,
			"private_mode":  privateActive,
			"mode":          authMode,
		},
		"config":          cfg,
		"bookmarks":       bookmarks,
		"todos":           todos,
		"countdowns":      countdowns,
		"plans":           plans,
		"wallpapers":      wallpapers,
		"bing_wallpapers": bingItems,
		"bing_has_more":   bingHasMore,
	})
}
