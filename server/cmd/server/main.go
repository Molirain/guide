package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/api"
	"focusguide/server/internal/auth"
	"focusguide/server/internal/config"
	"focusguide/server/internal/service"
	"focusguide/server/internal/store"
	"focusguide/server/internal/telemetry"
)

func main() {
	cfg := config.Load()
	gin.SetMode(cfg.GinMode)

	// Ensure runtime data subdirectories exist.
	for _, dir := range []string{cfg.DataDir, cfg.WallpapersDir(), cfg.IconsDir(), cfg.CacheDir()} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			log.Fatalf("failed to create runtime directory %s: %v", dir, err)
		}
	}

	st, err := store.Open(cfg.DBPath())
	if err != nil {
		log.Fatalf("failed to initialize sqlite store: %v", err)
	}
	defer func() { _ = st.Close() }()

	authMgr, err := auth.NewManager(cfg.AdminPassword, cfg.AuthSecret, cfg.DataDir)
	if err != nil {
		log.Fatalf("failed to initialize auth manager: %v", err)
	}

	hub := telemetry.NewHub().WithPersistence(st, cfg.TelemetryRetentionDays)

	// Load existing registered probe nodes & custom group order into telemetry hub on startup.
	if groupOrder, err := st.GetNodeGroupOrder(context.Background()); err == nil && len(groupOrder) > 0 {
		hub.SetGroupOrder(groupOrder)
	}
	if existingNodes, err := st.ListNodes(context.Background()); err != nil {
		log.Printf("warning: unable to preload nodes into telemetry hub: %v", err)
	} else {
		for _, n := range existingNodes {
			hub.SyncNode(n, false)
		}
		hub.RefreshPersistedSummaries(context.Background())
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	go hub.Start(ctx)

	if cfg.EnableMockNodes {
		telemetry.StartMockNodes(ctx, hub)
		log.Printf("telemetry mock nodes enabled (3 simulated online nodes)")
	}

	bingSvc := service.NewBingService(cfg.CacheDir())
	faviconSvc := service.NewFaviconService(cfg.IconsDir()).WithAllowedHosts(cfg.FaviconAllowHosts)
	if err := faviconSvc.WithMTLS(cfg.FaviconClientCert, cfg.FaviconClientKey, cfg.FaviconCACert); err != nil {
		log.Printf("warning: favicon mTLS disabled due to config error: %v", err)
	} else if cfg.FaviconClientCert != "" {
		log.Printf("favicon fetcher mTLS client certificate enabled")
	}

	// Periodically refresh server-managed bookmark icons older than 7 days in the background.
	go faviconSvc.StartWeeklyRefresher(ctx, func(bgCtx context.Context) []string {
		items, err := st.ListBookmarks(bgCtx)
		if err != nil {
			return nil
		}
		urls := make([]string, 0, len(items))
		for _, b := range items {
			if b.Type == "link" && (b.IconType == "" || b.IconType == "auto") && b.URL != "" {
				urls = append(urls, b.URL)
			}
		}
		return urls
	})

	router := api.NewRouter(api.Dependencies{
		Config:    cfg,
		Store:     st,
		Auth:      authMgr,
		Bing:      bingSvc,
		Favicon:   faviconSvc,
		Telemetry: hub,
	})

	srv := &http.Server{
		Addr:              cfg.Addr(),
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	go func() {
		log.Printf("FocusGuide server listening on http://%s (data=%s, auth=%s, private=%v, mock_nodes=%v)",
			cfg.Addr(), cfg.DataDir, authMgr.Mode(), cfg.PrivateMode && authMgr.Required(), cfg.EnableMockNodes)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("http server error: %v", err)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh

	log.Println("shutting down FocusGuide server...")
	cancel()

	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer shutdownCancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("graceful shutdown error: %v", err)
	}
}
