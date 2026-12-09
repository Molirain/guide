package service

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"focusguide/server/internal/model"
)

const (
	defaultBingEndpoint        = "https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN"
	defaultBingHistoryEndpoint = "https://www.bing.com/HPImageArchive.aspx?format=js&idx=7&n=8&mkt=zh-CN"
	bingBaseURL                = "https://www.bing.com"
	bingCacheTTL               = 6 * time.Hour
	maxArchivedBingItems       = 120
)

type bingDiskCache struct {
	FetchedAt     int64                 `json:"fetched_at"`
	HistoryLoaded bool                  `json:"history_loaded,omitempty"`
	Items         []model.BingWallpaper `json:"items"`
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

// BingService proxies Bing daily wallpapers with 6-hour in-memory and local persistent history cache.
type BingService struct {
	mu            sync.RWMutex
	endpoint      string
	cachePath     string
	client        *http.Client
	ttl           time.Duration
	cachedAt      time.Time
	historyLoaded bool
	items         []model.BingWallpaper
}

// NewBingService constructs a BingService using cacheDir for persistent JSON caching.
func NewBingService(cacheDir string) *BingService {
	s := &BingService{
		endpoint:  defaultBingEndpoint,
		cachePath: filepath.Join(cacheDir, "bing_wallpapers.json"),
		client:    &http.Client{Timeout: 12 * time.Second},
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

// GetWallpapers returns recent Bing wallpapers, serving from memory/disk cache for 6 hours.
func (s *BingService) GetWallpapers(ctx context.Context, forceRefresh bool) ([]model.BingWallpaper, time.Time, error) {
	items, ts, _, err := s.GetWallpapersWithHistory(ctx, forceRefresh, false)
	return items, ts, err
}

// GetWallpapersWithHistory returns recent Bing wallpapers and optionally pulls the older Bing archive
// batch (idx=7&n=8) while merging into local persistent history so older days are accumulated over time.
func (s *BingService) GetWallpapersWithHistory(ctx context.Context, forceRefresh bool, includeMore bool) ([]model.BingWallpaper, time.Time, bool, error) {
	s.mu.RLock()
	cacheFresh := len(s.items) > 0 && time.Since(s.cachedAt) < s.ttl
	if !forceRefresh && cacheFresh && (!includeMore || s.historyLoaded) {
		out := make([]model.BingWallpaper, len(s.items))
		copy(out, s.items)
		ts := s.cachedAt
		hasMoreUpstream := !s.historyLoaded
		s.mu.RUnlock()
		return out, ts, hasMoreUpstream, nil
	}
	staleItems := make([]model.BingWallpaper, len(s.items))
	copy(staleItems, s.items)
	staleAt := s.cachedAt
	wasHistoryLoaded := s.historyLoaded
	endpoint := s.endpoint
	client := s.client
	s.mu.RUnlock()

	var fetched []model.BingWallpaper
	var primaryErr error

	// Fetch primary batch (days 0..7) when stale, empty, or force-refreshed.
	if forceRefresh || !cacheFresh || len(staleItems) == 0 {
		primaryItems, err := s.fetchUpstream(ctx, client, endpoint)
		if err != nil {
			primaryErr = err
		} else {
			fetched = append(fetched, primaryItems...)
		}
	}

	// Fetch extended archive batch (days 7..14) when user requests more history.
	fetchedMore := wasHistoryLoaded
	if includeMore && (forceRefresh || !wasHistoryLoaded || !cacheFresh) {
		historyURL := historyEndpointFor(endpoint)
		moreItems, err := s.fetchUpstream(ctx, client, historyURL)
		if err == nil {
			fetched = append(fetched, moreItems...)
			fetchedMore = true
		} else if len(fetched) == 0 && len(staleItems) == 0 {
			primaryErr = err
		}
	}

	if len(fetched) == 0 && primaryErr != nil {
		if len(staleItems) > 0 {
			return staleItems, staleAt, !wasHistoryLoaded, nil
		}
		return nil, time.Time{}, false, primaryErr
	}

	merged := mergeBingWallpapers(fetched, staleItems)
	now := time.Now()
	if !forceRefresh && cacheFresh && len(fetched) == 0 {
		now = staleAt
	}

	s.mu.Lock()
	s.items = merged
	s.cachedAt = now
	if fetchedMore {
		s.historyLoaded = true
	} else if forceRefresh {
		s.historyLoaded = false
	}
	hasMoreUpstream := !s.historyLoaded
	s.mu.Unlock()

	s.saveDiskCache(merged, now, !hasMoreUpstream)

	out := make([]model.BingWallpaper, len(merged))
	copy(out, merged)
	return out, now, hasMoreUpstream, nil
}

// DownloadImage safely downloads a Bing wallpaper image (preventing SSRF) capped at maxBytes.
func (s *BingService) DownloadImage(ctx context.Context, rawURL string, maxBytes int64) ([]byte, error) {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return nil, fmt.Errorf("invalid wallpaper URL")
	}

	s.mu.RLock()
	client := s.client
	endpoint := s.endpoint
	s.mu.RUnlock()

	if !isAllowedBingHost(parsed.Hostname(), endpoint) {
		return nil, fmt.Errorf("wallpaper URL host %q is not an allowed Bing host", parsed.Hostname())
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, parsed.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "FocusGuide/1.0 (+https://github.com/Molirain/guide)")
	req.Header.Set("Accept", "image/*,*/*;q=0.8")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("download bing image: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("bing image returned status %d", resp.StatusCode)
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read bing image bytes: %w", err)
	}
	if len(data) == 0 {
		return nil, fmt.Errorf("downloaded bing image is empty")
	}
	if int64(len(data)) > maxBytes {
		return nil, fmt.Errorf("bing image exceeds max size of %d MB", maxBytes>>20)
	}
	return data, nil
}

func isAllowedBingHost(host string, configuredEndpoint string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	switch h {
	case "www.bing.com", "cn.bing.com", "bing.com", "s.cn.bing.net":
		return true
	}
	if strings.HasSuffix(h, ".bing.com") || strings.HasSuffix(h, ".bing.net") {
		return true
	}
	if ep, err := url.Parse(configuredEndpoint); err == nil && ep.Hostname() != "" {
		if strings.EqualFold(h, ep.Hostname()) {
			return true
		}
	}
	return false
}

func historyEndpointFor(endpoint string) string {
	if endpoint == defaultBingEndpoint {
		return defaultBingHistoryEndpoint
	}
	if strings.Contains(endpoint, "idx=0") {
		return strings.Replace(endpoint, "idx=0", "idx=7", 1)
	}
	sep := "?"
	if strings.Contains(endpoint, "?") {
		sep = "&"
	}
	return endpoint + sep + "idx=7&n=8"
}

func mergeBingWallpapers(fresh []model.BingWallpaper, existing []model.BingWallpaper) []model.BingWallpaper {
	byKey := make(map[string]model.BingWallpaper, len(fresh)+len(existing))
	keyOf := func(item model.BingWallpaper) string {
		if strings.TrimSpace(item.StartDate) != "" {
			return strings.TrimSpace(item.StartDate)
		}
		if strings.TrimSpace(item.UHDURL) != "" {
			return strings.TrimSpace(item.UHDURL)
		}
		return strings.TrimSpace(item.URL)
	}

	// Insert existing first so freshly fetched metadata overwrites stale entries cleanly.
	for _, item := range existing {
		k := keyOf(item)
		if k != "" {
			byKey[k] = item
		}
	}
	for _, item := range fresh {
		k := keyOf(item)
		if k != "" {
			byKey[k] = item
		}
	}

	merged := make([]model.BingWallpaper, 0, len(byKey))
	for _, item := range byKey {
		merged = append(merged, item)
	}
	sort.Slice(merged, func(i, j int) bool {
		if merged[i].StartDate != merged[j].StartDate {
			return merged[i].StartDate > merged[j].StartDate
		}
		return merged[i].URL > merged[j].URL
	})
	if len(merged) > maxArchivedBingItems {
		merged = merged[:maxArchivedBingItems]
	}
	return merged
}

func (s *BingService) fetchUpstream(ctx context.Context, client *http.Client, endpoint string) ([]model.BingWallpaper, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "FocusGuide/1.0 (+https://github.com/Molirain/guide)")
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
	s.historyLoaded = disk.HistoryLoaded
}

func (s *BingService) saveDiskCache(items []model.BingWallpaper, fetchedAt time.Time, historyLoaded bool) {
	if s.cachePath == "" {
		return
	}
	if err := os.MkdirAll(filepath.Dir(s.cachePath), 0o755); err != nil {
		return
	}
	payload, err := json.Marshal(bingDiskCache{
		FetchedAt:     fetchedAt.Unix(),
		HistoryLoaded: historyLoaded,
		Items:         items,
	})
	if err != nil {
		return
	}
	_ = os.WriteFile(s.cachePath, payload, 0o644)
}
