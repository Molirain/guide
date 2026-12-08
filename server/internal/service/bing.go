package service

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"focusguide/server/internal/model"
)

const (
	defaultBingEndpoint = "https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN"
	bingBaseURL         = "https://www.bing.com"
	bingCacheTTL        = 6 * time.Hour
)

type bingDiskCache struct {
	FetchedAt int64                 `json:"fetched_at"`
	Items     []model.BingWallpaper `json:"items"`
}

type bingAPIResponse struct {
	Images []struct {
		StartDate string `json:"startdate"`
		EndDate   string `json:"enddate"`
		URL       string `json:"url"`
		URLBase   string `json:"urlbase"`
		Title     string `json:"title"`
		Copyright string `json:"copyright"`
	} `json:"images"`
}

// BingService proxies Bing daily wallpapers with 6-hour in-memory and local file cache.
type BingService struct {
	mu        sync.RWMutex
	endpoint  string
	cachePath string
	client    *http.Client
	ttl       time.Duration

	cachedAt time.Time
	items    []model.BingWallpaper
}

// NewBingService constructs a BingService using cacheDir for persistent JSON caching.
func NewBingService(cacheDir string) *BingService {
	s := &BingService{
		endpoint:  defaultBingEndpoint,
		cachePath: filepath.Join(cacheDir, "bing_wallpapers.json"),
		client:    &http.Client{Timeout: 8 * time.Second},
		ttl:       bingCacheTTL,
	}
	s.loadDiskCache()
	return s
}

// WithEndpoint overrides the upstream Bing URL (used in tests).
func (s *BingService) WithEndpoint(endpoint string) *BingService {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.endpoint = endpoint
	return s
}

// WithHTTPClient overrides the HTTP client (used in tests).
func (s *BingService) WithHTTPClient(client *http.Client) *BingService {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.client = client
	return s
}

// GetWallpapers returns up to 8 recent Bing wallpapers, serving from memory/disk cache for 6 hours.
func (s *BingService) GetWallpapers(ctx context.Context, forceRefresh bool) ([]model.BingWallpaper, time.Time, error) {
	s.mu.RLock()
	if !forceRefresh && len(s.items) > 0 && time.Since(s.cachedAt) < s.ttl {
		out := make([]model.BingWallpaper, len(s.items))
		copy(out, s.items)
		ts := s.cachedAt
		s.mu.RUnlock()
		return out, ts, nil
	}
	staleItems := make([]model.BingWallpaper, len(s.items))
	copy(staleItems, s.items)
	staleAt := s.cachedAt
	endpoint := s.endpoint
	client := s.client
	s.mu.RUnlock()

	items, err := s.fetchUpstream(ctx, client, endpoint)
	if err != nil {
		// Graceful fallback to stale cache if available.
		if len(staleItems) > 0 {
			return staleItems, staleAt, nil
		}
		return nil, time.Time{}, err
	}

	now := time.Now()
	s.mu.Lock()
	s.items = items
	s.cachedAt = now
	s.mu.Unlock()

	s.saveDiskCache(items, now)

	out := make([]model.BingWallpaper, len(items))
	copy(out, items)
	return out, now, nil
}

func (s *BingService) fetchUpstream(ctx context.Context, client *http.Client, endpoint string) ([]model.BingWallpaper, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "FocusGuide/1.0 (+https://github.com/focusguide)")
	req.Header.Set("Accept", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request bing upstream: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("bing upstream returned status %d", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("read bing response: %w", err)
	}

	var parsed bingAPIResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, fmt.Errorf("decode bing response: %w", err)
	}

	items := make([]model.BingWallpaper, 0, len(parsed.Images))
	for _, img := range parsed.Images {
		fullURL := resolveBingURL(img.URL)
		uhdURL := fullURL
		if img.URLBase != "" {
			uhdURL = resolveBingURL(img.URLBase + "_UHD.jpg")
		} else if strings.Contains(fullURL, "_1920x1080") {
			uhdURL = strings.Replace(fullURL, "_1920x1080", "_UHD", 1)
		}
		title := strings.TrimSpace(img.Title)
		if title == "" {
			title = strings.TrimSpace(img.Copyright)
		}
		items = append(items, model.BingWallpaper{
			URL:       fullURL,
			UHDURL:    uhdURL,
			Title:     title,
			Copyright: strings.TrimSpace(img.Copyright),
			StartDate: img.StartDate,
			EndDate:   img.EndDate,
		})
	}
	return items, nil
}

func resolveBingURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if strings.HasPrefix(raw, "http://") || strings.HasPrefix(raw, "https://") {
		return raw
	}
	if !strings.HasPrefix(raw, "/") {
		raw = "/" + raw
	}
	return bingBaseURL + raw
}

func (s *BingService) loadDiskCache() {
	raw, err := os.ReadFile(s.cachePath)
	if err != nil {
		return
	}
	var disk bingDiskCache
	if err := json.Unmarshal(raw, &disk); err != nil || len(disk.Items) == 0 {
		return
	}
	s.items = disk.Items
	s.cachedAt = time.Unix(disk.FetchedAt, 0)
}

func (s *BingService) saveDiskCache(items []model.BingWallpaper, fetchedAt time.Time) {
	if s.cachePath == "" {
		return
	}
	if err := os.MkdirAll(filepath.Dir(s.cachePath), 0o755); err != nil {
		return
	}
	payload, err := json.Marshal(bingDiskCache{
		FetchedAt: fetchedAt.Unix(),
		Items:     items,
	})
	if err != nil {
		return
	}
	_ = os.WriteFile(s.cachePath, payload, 0o644)
}
