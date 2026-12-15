package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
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
	"sync"
	"time"

	"golang.org/x/net/html"
)

const (
	faviconCacheTTL    = 7 * 24 * time.Hour
	negativeCacheTTL   = 10 * time.Minute
	maxHTMLReadBytes   = 512 * 1024 // 512 KB
	maxFaviconBytes    = 2 << 20    // 2 MB (server-side download cap)
	maxClientIconBytes = 512 * 1024 // 512 KB (client upload cap)
	faviconHTTPTimeout = 6 * time.Second
	faviconUserAgent   = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

var (
	ErrFaviconNotFound   = errors.New("favicon not found")
	ErrInvalidFaviconURL = errors.New("invalid url")
	ErrInvalidFaviconImg = errors.New("invalid favicon image data")
)

type faviconMeta struct {
	ContentType string `json:"content_type"`
	FetchedAt   int64  `json:"fetched_at"`
	SourceURL   string `json:"source_url"`
	Source      string `json:"source,omitempty"` // "server" | "client" (client uploads never expire)
}

// FaviconResult contains raw icon bytes and MIME type.
type FaviconResult struct {
	Data        []byte
	ContentType string
	Source      string
}

// FaviconService fetches, parses, and caches website favicons on disk under data/icons/.
// It also supports client-uploaded favicons (permanent local cache) so sites unreachable
// from the server remain cached permanently once synced by any visiting browser.
type FaviconService struct {
	iconsDir          string
	client            *http.Client
	allowPrivateHosts bool

	negMu    sync.RWMutex
	negCache map[string]time.Time // cacheKey -> failure expiry time
}

// NewFaviconService creates a FaviconService saving icons into iconsDir.
func NewFaviconService(iconsDir string) *FaviconService {
	_ = os.MkdirAll(iconsDir, 0o755)
	return &FaviconService{
		iconsDir: iconsDir,
		client: &http.Client{
			Timeout: faviconHTTPTimeout,
			Transport: &http.Transport{
				Proxy: http.ProxyFromEnvironment,
			},
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= 5 {
					return errors.New("too many redirects")
				}
				return nil
			},
		},
		negCache: make(map[string]time.Time),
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

// WithMTLS configures optional client certificate + custom CA for fetching favicons from mTLS-protected origins.
// Client certificates are only presented when an upstream HTTPS server explicitly requests one during TLS handshake.
func (s *FaviconService) WithMTLS(clientCertPath, clientKeyPath, caCertPath string) error {
	if clientCertPath == "" && clientKeyPath == "" && caCertPath == "" {
		return nil
	}
	if (clientCertPath != "") != (clientKeyPath != "") {
		return fmt.Errorf("both FAVICON_CLIENT_CERT and FAVICON_CLIENT_KEY must be set together")
	}

	tlsCfg := &tls.Config{MinVersion: tls.VersionTLS12}
	if clientCertPath != "" && clientKeyPath != "" {
		initial, err := tls.LoadX509KeyPair(clientCertPath, clientKeyPath)
		if err != nil {
			return fmt.Errorf("load favicon mTLS keypair: %w", err)
		}
		var mu sync.Mutex
		cached := initial
		tlsCfg.GetClientCertificate = func(*tls.CertificateRequestInfo) (*tls.Certificate, error) {
			mu.Lock()
			defer mu.Unlock()
			if reloaded, err := tls.LoadX509KeyPair(clientCertPath, clientKeyPath); err == nil {
				cached = reloaded
			}
			out := cached
			return &out, nil
		}
	}

	if caCertPath != "" {
		caPEM, err := os.ReadFile(caCertPath)
		if err != nil {
			return fmt.Errorf("read FAVICON_CA_CERT: %w", err)
		}
		pool, err := x509.SystemCertPool()
		if err != nil || pool == nil {
			pool = x509.NewCertPool()
		}
		if !pool.AppendCertsFromPEM(caPEM) {
			return fmt.Errorf("parse FAVICON_CA_CERT: no valid PEM certificates found")
		}
		tlsCfg.RootCAs = pool
	}

	s.client = &http.Client{
		Timeout: faviconHTTPTimeout,
		Transport: &http.Transport{
			Proxy:           http.ProxyFromEnvironment,
			TLSClientConfig: tlsCfg,
		},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("too many redirects")
			}
			return nil
		},
	}
	return nil
}

// HasCached reports whether a valid cached icon already exists on disk for rawURL's origin.
func (s *FaviconService) HasCached(rawURL string) bool {
	parsed, err := normalizeTargetURL(rawURL)
	if err != nil {
		return false
	}
	cacheKey := hashString(parsed.Scheme + "://" + parsed.Host)
	_, ok, _ := s.readCacheEntry(cacheKey)
	return ok
}

// FilterMissing returns the subset of URLs whose origins do not yet have a cached icon on disk.
func (s *FaviconService) FilterMissing(urls []string) []string {
	seen := make(map[string]struct{}, len(urls))
	missing := make([]string, 0)
	for _, raw := range urls {
		parsed, err := normalizeTargetURL(raw)
		if err != nil {
			continue
		}
		origin := parsed.Scheme + "://" + parsed.Host
		if _, dup := seen[origin]; dup {
			continue
		}
		seen[origin] = struct{}{}
		if !s.HasCached(raw) {
			missing = append(missing, raw)
		}
	}
	return missing
}

// StoreClientIcon validates and permanently saves an icon uploaded by a visiting browser
// under the same origin cache key used by Fetch.
func (s *FaviconService) StoreClientIcon(rawURL string, data []byte, headerContentType string) (*FaviconResult, error) {
	parsed, err := normalizeTargetURL(rawURL)
	if err != nil {
		return nil, err
	}
	if len(data) == 0 || len(data) > maxClientIconBytes {
		return nil, fmt.Errorf("%w: size must be between 1 byte and 512 KB", ErrInvalidFaviconImg)
	}

	ct := detectIconContentType(headerContentType, rawURL, data)
	if ct == "" {
		return nil, fmt.Errorf("%w: unsupported image format", ErrInvalidFaviconImg)
	}

	origin := parsed.Scheme + "://" + parsed.Host
	cacheKey := hashString(origin)
	res := &FaviconResult{
		Data:        data,
		ContentType: ct,
		Source:      "client",
	}
	if err := s.writeCache(cacheKey, "client-sync://"+parsed.Host, res, "client"); err != nil {
		return nil, err
	}
	s.clearNegativeCache(cacheKey)
	return res, nil
}

// DeleteCache removes any cached favicon files (including client-uploaded entries) and negative cache for rawURL's origin.
func (s *FaviconService) DeleteCache(rawURL string) error {
	parsed, err := normalizeTargetURL(rawURL)
	if err != nil {
		return err
	}
	origin := parsed.Scheme + "://" + parsed.Host
	cacheKey := hashString(origin)
	s.clearNegativeCache(cacheKey)
	if s.iconsDir != "" {
		_ = os.Remove(filepath.Join(s.iconsDir, cacheKey+".bin"))
		_ = os.Remove(filepath.Join(s.iconsDir, cacheKey+".meta.json"))
	}
	return nil
}

// Refresh purges any existing cache entry for rawURL's origin and immediately attempts a fresh server-side fetch.
func (s *FaviconService) Refresh(ctx context.Context, rawURL string) (*FaviconResult, error) {
	if err := s.DeleteCache(rawURL); err != nil {
		return nil, err
	}
	return s.Fetch(ctx, rawURL)
}

// Fetch returns a cached or freshly fetched favicon for rawURL.
// Client-synced icons never expire; expired server-fetched icons gracefully fall back
// to stale disk data if re-fetching fails (e.g. site blocked from server).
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

	stale, hasDisk, fresh := s.readCacheEntry(cacheKey)
	if hasDisk && fresh {
		return stale, nil
	}

	// Avoid blocking repeatedly for blocked/unreachable origins within the short negative TTL.
	if s.isNegativeCached(cacheKey) {
		if hasDisk {
			return stale, nil
		}
		return nil, ErrFaviconNotFound
	}

	// Step 1: Try parsing HTML <link rel="icon"> tags on target page.
	candidates := s.discoverIconURLs(ctx, parsed)
	// Always append common standard icon paths as fallbacks at the end.
	for _, p := range []string{"/favicon.ico", "/favicon.svg", "/favicon.png", "/apple-touch-icon.png", "/logo.png", "/logo.svg"} {
		candidates = appendUnique(candidates, origin+p)
	}

	for _, iconURL := range candidates {
		if strings.HasPrefix(iconURL, "data:") {
			if data, ct, ok := parseDataURIIcon(iconURL); ok {
				res := &FaviconResult{Data: data, ContentType: ct, Source: "server"}
				_ = s.writeCache(cacheKey, "data-uri", res, "server")
				s.clearNegativeCache(cacheKey)
				return res, nil
			}
			continue
		}
		u, err := url.Parse(iconURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
			continue
		}
		if !s.allowPrivateHosts && isPrivateOrLocalHost(u.Hostname()) {
			continue
		}
		res, err := s.downloadIcon(ctx, iconURL)
		if err == nil && len(res.Data) > 0 {
			res.Source = "server"
			_ = s.writeCache(cacheKey, iconURL, res, "server")
			s.clearNegativeCache(cacheKey)
			return res, nil
		}
	}

	s.setNegativeCache(cacheKey)
	if hasDisk {
		// Never break a previously working cached icon just because refresh failed.
		return stale, nil
	}
	return nil, ErrFaviconNotFound
}

func (s *FaviconService) isNegativeCached(key string) bool {
	s.negMu.RLock()
	exp, ok := s.negCache[key]
	s.negMu.RUnlock()
	if !ok {
		return false
	}
	if time.Now().After(exp) {
		s.clearNegativeCache(key)
		return false
	}
	return true
}

func (s *FaviconService) setNegativeCache(key string) {
	s.negMu.Lock()
	s.negCache[key] = time.Now().Add(negativeCacheTTL)
	s.negMu.Unlock()
}

func (s *FaviconService) clearNegativeCache(key string) {
	s.negMu.Lock()
	delete(s.negCache, key)
	s.negMu.Unlock()
}

func (s *FaviconService) discoverIconURLs(ctx context.Context, pageURL *url.URL) []string {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, pageURL.String(), nil)
	if err != nil {
		return nil
	}
	req.Header.Set("User-Agent", faviconUserAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")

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
			if href != "" {
				if strings.HasPrefix(strings.ToLower(href), "data:image/") {
					if containsRelToken(rel, "icon") {
						primaryIcons = appendUnique(primaryIcons, href)
					} else if strings.Contains(rel, "apple-touch-icon") {
						touchIcons = appendUnique(touchIcons, href)
					}
				} else {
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
	req.Header.Set("User-Agent", faviconUserAgent)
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

	// Reject obvious HTML error pages masquerading as icons.
	lowerPrefix := bytes.ToLower(trimmed[:min(len(trimmed), 64)])
	if bytes.HasPrefix(lowerPrefix, []byte("<!doctype")) || bytes.HasPrefix(lowerPrefix, []byte("<html")) {
		return ""
	}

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

	// Detect AVIF ISO-BMFF header.
	if len(data) >= 12 && string(data[4:8]) == "ftyp" {
		brand := string(data[8:12])
		if brand == "avif" || brand == "avis" {
			return "image/avif"
		}
	}

	sniffed := strings.ToLower(strings.Split(http.DetectContentType(data), ";")[0])
	if strings.HasPrefix(sniffed, "image/") {
		return sniffed
	}
	if strings.HasPrefix(lowerHeader, "image/") {
		return lowerHeader
	}
	if strings.HasSuffix(strings.ToLower(iconURL), ".ico") {
		return "image/x-icon"
	}
	return ""
}

// readCacheEntry returns (result, existsOnDisk, isFresh).
// Client-uploaded favicons are always considered fresh so blocked-site icons never expire.
func (s *FaviconService) readCacheEntry(key string) (*FaviconResult, bool, bool) {
	metaPath := filepath.Join(s.iconsDir, key+".meta.json")
	binPath := filepath.Join(s.iconsDir, key+".bin")

	metaBytes, err := os.ReadFile(metaPath)
	if err != nil {
		return nil, false, false
	}
	var meta faviconMeta
	if err := json.Unmarshal(metaBytes, &meta); err != nil {
		return nil, false, false
	}
	data, err := os.ReadFile(binPath)
	if err != nil || len(data) == 0 {
		return nil, false, false
	}
	fresh := meta.Source == "client" || time.Since(time.Unix(meta.FetchedAt, 0)) <= faviconCacheTTL
	return &FaviconResult{
		Data:        data,
		ContentType: meta.ContentType,
		Source:      meta.Source,
	}, true, fresh
}

func (s *FaviconService) writeCache(key, sourceURL string, res *FaviconResult, source string) error {
	if s.iconsDir == "" {
		return nil
	}
	if err := os.MkdirAll(s.iconsDir, 0o755); err != nil {
		return err
	}
	metaBytes, err := json.Marshal(faviconMeta{
		ContentType: res.ContentType,
		FetchedAt:   time.Now().Unix(),
		SourceURL:   sourceURL,
		Source:      source,
	})
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(s.iconsDir, key+".bin"), res.Data, 0o644); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(s.iconsDir, key+".meta.json"), metaBytes, 0o644)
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

func parseDataURIIcon(raw string) ([]byte, string, bool) {
	comma := strings.IndexByte(raw, ',')
	if comma <= 5 {
		return nil, "", false
	}
	header := raw[5:comma]
	payload := raw[comma+1:]
	isBase64 := strings.HasSuffix(strings.ToLower(header), ";base64")
	mime := strings.ToLower(strings.TrimSuffix(header, ";base64"))
	if semi := strings.IndexByte(mime, ';'); semi >= 0 {
		mime = mime[:semi]
	}
	var data []byte
	var err error
	if isBase64 {
		data, err = base64.StdEncoding.DecodeString(payload)
	} else {
		var unescaped string
		unescaped, err = url.PathUnescape(payload)
		data = []byte(unescaped)
	}
	if err != nil || len(data) == 0 || len(data) > maxFaviconBytes {
		return nil, "", false
	}
	ct := detectIconContentType(mime, "", data)
	if ct == "" {
		return nil, "", false
	}
	return data, ct, true
}
