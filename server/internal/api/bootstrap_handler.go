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
	store   *store.Store
	authMgr *auth.Manager
	bing    *service.BingService
}

func NewBootstrapHandler(st *store.Store, authMgr *auth.Manager, bing *service.BingService) *BootstrapHandler {
	return &BootstrapHandler{
		store:   st,
		authMgr: authMgr,
		bing:    bing,
	}
}

func (h *BootstrapHandler) Get(c *gin.Context) {
	ctx := c.Request.Context()

	token := extractAuthToken(c)
	authRequired := h.authMgr.Required()
	authenticated := !authRequired || h.authMgr.Verify(token)
	authMode := h.authMgr.Mode()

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
	etag := fmt.Sprintf(`W/"fg-r%d-a%d-%s-b%s-%d"`, rev, authFlag, authMode, bingHead, len(bingItems))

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
			"mode":          authMode,
		},
		"config":          cfg,
		"bookmarks":       bookmarks,
		"todos":           todos,
		"countdowns":      countdowns,
		"wallpapers":      wallpapers,
		"bing_wallpapers": bingItems,
		"bing_has_more":   bingHasMore,
	})
}
