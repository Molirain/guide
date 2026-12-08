package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/net/html"
)

const (
	faviconCacheTTL    = 7 * 24 * time.Hour
	maxHTMLReadBytes   = 512 * 1024 // 512 KB
	maxFaviconBytes    = 2 << 20    // 2 MB
	faviconHTTPTimeout = 6 * time.Second
)

var (
	ErrFaviconNotFound   = errors.New("favicon not found")
	ErrInvalidFaviconURL = errors.New("invalid url")
)

type faviconMeta struct {
	ContentType string `json:"content_type"`
	FetchedAt   int64  `json:"fetched_at"`
	SourceURL   string `json:"source_url"`
}

// FaviconResult contains raw icon bytes and MIME type.
type FaviconResult struct {
	Data        []byte
	ContentType string
}

// FaviconService fetches, parses, and caches website favicons on disk under data/icons/.
type FaviconService struct {
	iconsDir          string
	client            *http.Client
	allowPrivateHosts bool
}

// NewFaviconService creates a FaviconService saving icons into iconsDir.
func NewFaviconService(iconsDir string) *FaviconService {
	_ = os.MkdirAll(iconsDir, 0o755)
	return &FaviconService{
		iconsDir: iconsDir,
		client: &http.Client{
			Timeout: faviconHTTPTimeout,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= 5 {
					return errors.New("too many redirects")
				}
				return nil
			},
		},
	}
}

// SetAllowPrivateHosts enables fetching loopback/private addresses (intended for tests).
func (s *FaviconService) SetAllowPrivateHosts(allow bool) *FaviconService {
	s.allowPrivateHosts = allow
	return s
}

// WithHTTPClient overrides the HTTP client used for fetching pages and icons (intended for tests).
func (s *FaviconService) WithHTTPClient(client *http.Client) *FaviconService {
	if client != nil {
		s.client = client
	}
	return s
}

// Fetch returns a cached or freshly fetched favicon for rawURL.
func (s *FaviconService) Fetch(ctx context.Context, rawURL string) (*FaviconResult, error) {
	parsed, err := normalizeTargetURL(rawURL)
	if err != nil {
		return nil, err
	}
	if !s.allowPrivateHosts && isPrivateOrLocalHost(parsed.Hostname()) {
		return nil, fmt.Errorf("%w: private or local hosts are blocked", ErrInvalidFaviconURL)
	}

	origin := parsed.Scheme + "://" + parsed.Host
	cacheKey := hashString(origin)

	if cached, ok := s.readCache(cacheKey); ok {
		return cached, nil
	}

	// Step 1: Try parsing HTML <link rel="icon"> tags on target page.
	candidates := s.discoverIconURLs(ctx, parsed)
	// Always append standard /favicon.ico fallback at the end.
	fallback := origin + "/favicon.ico"
	candidates = appendUnique(candidates, fallback)

	for _, iconURL := range candidates {
		u, err := url.Parse(iconURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
			continue
		}
		if !s.allowPrivateHosts && isPrivateOrLocalHost(u.Hostname()) {
			continue
		}
		res, err := s.downloadIcon(ctx, iconURL)
		if err == nil && len(res.Data) > 0 {
			s.writeCache(cacheKey, iconURL, res)
			return res, nil
		}
	}

	return nil, ErrFaviconNotFound
}

func (s *FaviconService) discoverIconURLs(ctx context.Context, pageURL *url.URL) []string {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, pageURL.String(), nil)
	if err != nil {
		return nil
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; FocusGuide/1.0)")
	req.Header.Set("Accept", "text/html,application/xhtml+xml")

	resp, err := s.client.Do(req)
	if err != nil {
		return nil
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode < 200 || resp.StatusCode >= 400 {
		return nil
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxHTMLReadBytes))
	if err != nil {
		return nil
	}

	baseURL := resp.Request.URL
	if baseURL == nil {
		baseURL = pageURL
	}

	doc, err := html.Parse(bytes.NewReader(body))
	if err != nil {
		return nil
	}

	var primaryIcons []string
	var touchIcons []string

	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode && strings.EqualFold(n.Data, "link") {
			var rel, href string
			for _, attr := range n.Attr {
				switch strings.ToLower(attr.Key) {
				case "rel":
					rel = strings.ToLower(strings.TrimSpace(attr.Val))
				case "href":
					href = strings.TrimSpace(attr.Val)
				}
			}
			if href != "" && !strings.HasPrefix(href, "data:") {
				resolved, err := baseURL.Parse(href)
				if err == nil && (resolved.Scheme == "http" || resolved.Scheme == "https") {
					switch {
					case containsRelToken(rel, "icon"):
						primaryIcons = appendUnique(primaryIcons, resolved.String())
					case strings.Contains(rel, "apple-touch-icon"):
						touchIcons = appendUnique(touchIcons, resolved.String())
					}
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(doc)

	return append(primaryIcons, touchIcons...)
}

func (s *FaviconService) downloadIcon(ctx context.Context, iconURL string) (*FaviconResult, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, iconURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; FocusGuide/1.0)")
	req.Header.Set("Accept", "image/avif,image/webp,image/png,image/svg+xml,image/x-icon,image/*,*/*;q=0.8")

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return nil, ErrFaviconNotFound
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, maxFaviconBytes+1))
	if err != nil || len(data) == 0 || len(data) > maxFaviconBytes {
		return nil, ErrFaviconNotFound
	}

	ct := detectIconContentType(resp.Header.Get("Content-Type"), iconURL, data)
	if ct == "" {
		return nil, ErrFaviconNotFound
	}
	return &FaviconResult{
		Data:        data,
		ContentType: ct,
	}, nil
}

func detectIconContentType(headerCT, iconURL string, data []byte) string {
	lowerHeader := strings.ToLower(strings.TrimSpace(strings.Split(headerCT, ";")[0]))
	trimmed := bytes.TrimSpace(data)

	// Detect SVG by content or header.
	if lowerHeader == "image/svg+xml" ||
		bytes.HasPrefix(trimmed, []byte("<svg")) ||
		(bytes.HasPrefix(trimmed, []byte("<?xml")) && bytes.Contains(bytes.ToLower(trimmed[:min(len(trimmed), 256)]), []byte("<svg"))) {
		return "image/svg+xml"
	}

	// Detect ICO header (00 00 01 00).
	if len(data) >= 4 && data[0] == 0x00 && data[1] == 0x00 && data[2] == 0x01 && data[3] == 0x00 {
		return "image/x-icon"
	}

	sniffed := strings.ToLower(strings.Split(http.DetectContentType(data), ";")[0])
	if strings.HasPrefix(sniffed, "image/") {
		return sniffed
	}
	if strings.HasPrefix(lowerHeader, "image/") {
		return lowerHeader
	}
	if strings.HasSuffix(strings.ToLower(iconURL), ".ico") && !bytes.HasPrefix(bytes.ToLower(trimmed), []byte("<!doctype")) && !bytes.HasPrefix(bytes.ToLower(trimmed), []byte("<html")) {
		return "image/x-icon"
	}
	return ""
}

func (s *FaviconService) readCache(key string) (*FaviconResult, bool) {
	metaPath := filepath.Join(s.iconsDir, key+".meta.json")
	binPath := filepath.Join(s.iconsDir, key+".bin")

	metaBytes, err := os.ReadFile(metaPath)
	if err != nil {
		return nil, false
	}
	var meta faviconMeta
	if err := json.Unmarshal(metaBytes, &meta); err != nil {
		return nil, false
	}
	if time.Since(time.Unix(meta.FetchedAt, 0)) > faviconCacheTTL {
		return nil, false
	}
	data, err := os.ReadFile(binPath)
	if err != nil || len(data) == 0 {
		return nil, false
	}
	return &FaviconResult{
		Data:        data,
		ContentType: meta.ContentType,
	}, true
}

func (s *FaviconService) writeCache(key, sourceURL string, res *FaviconResult) {
	if s.iconsDir == "" {
		return
	}
	_ = os.MkdirAll(s.iconsDir, 0o755)
	metaBytes, err := json.Marshal(faviconMeta{
		ContentType: res.ContentType,
		FetchedAt:   time.Now().Unix(),
		SourceURL:   sourceURL,
	})
	if err != nil {
		return
	}
	_ = os.WriteFile(filepath.Join(s.iconsDir, key+".bin"), res.Data, 0o644)
	_ = os.WriteFile(filepath.Join(s.iconsDir, key+".meta.json"), metaBytes, 0o644)
}

func normalizeTargetURL(raw string) (*url.URL, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, fmt.Errorf("%w: empty url", ErrInvalidFaviconURL)
	}
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return nil, fmt.Errorf("%w: malformed url", ErrInvalidFaviconURL)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil, fmt.Errorf("%w: only http/https allowed", ErrInvalidFaviconURL)
	}
	return u, nil
}

func isPrivateOrLocalHost(host string) bool {
	lower := strings.ToLower(strings.TrimSpace(host))
	if lower == "localhost" || strings.HasSuffix(lower, ".local") || strings.HasSuffix(lower, ".internal") {
		return true
	}
	if ip := net.ParseIP(lower); ip != nil {
		return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified()
	}
	return false
}

func containsRelToken(rel, token string) bool {
	for _, part := range strings.Fields(rel) {
		if part == token {
			return true
		}
	}
	return false
}

func appendUnique(list []string, item string) []string {
	for _, existing := range list {
		if existing == item {
			return list
		}
	}
	return append(list, item)
}

func hashString(v string) string {
	sum := sha256.Sum256([]byte(v))
	return hex.EncodeToString(sum[:16])
}
