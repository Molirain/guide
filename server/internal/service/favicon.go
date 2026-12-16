package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	maxClientIconBytes      = 512 * 1024 // 512 KB upload cap
	maxCachedFaviconEntries = 500        // Prevent unbounded disk growth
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
	Source      string `json:"source,omitempty"`
}

// FaviconResult contains raw cached icon bytes, MIME type, and canonical origin.
type FaviconResult struct {
	Data        []byte
	ContentType string
	Source      string
	Origin      string
}

// FaviconService manages the local disk cache of bookmark icons under data/icons/.
// Icons are synced passively by the FocusGuide Companion browser extension (using the browser's
// native favicon pipeline, mTLS certificates, and proxy) — the server makes zero outbound icon requests.
type FaviconService struct {
	iconsDir string
}

// NewFaviconService creates a FaviconService storing cached icons in iconsDir.
func NewFaviconService(iconsDir string) *FaviconService {
	_ = os.MkdirAll(iconsDir, 0o755)
	return &FaviconService{iconsDir: iconsDir}
}

// Fetch returns the locally cached icon for rawURL's origin, or ErrFaviconNotFound if not yet synced.
func (s *FaviconService) Fetch(_ context.Context, rawURL string) (*FaviconResult, error) {
	parsed, err := normalizeTargetURL(rawURL)
	if err != nil {
		return nil, err
	}
	origin := parsed.Scheme + "://" + parsed.Host
	cacheKey := hashString(origin)
	res, ok := s.readCacheEntry(cacheKey, origin)
	if !ok {
		return nil, ErrFaviconNotFound
	}
	return res, nil
}

// HasCached reports whether a valid non-blank icon is cached on disk for rawURL's origin.
func (s *FaviconService) HasCached(rawURL string) bool {
	parsed, err := normalizeTargetURL(rawURL)
	if err != nil {
		return false
	}
	origin := parsed.Scheme + "://" + parsed.Host
	_, ok := s.readCacheEntry(hashString(origin), origin)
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

// StoreClientIcon validates and saves an icon synced by the browser extension under rawURL's origin.
func (s *FaviconService) StoreClientIcon(rawURL string, data []byte, headerContentType string) (*FaviconResult, error) {
	parsed, err := normalizeTargetURL(rawURL)
	if err != nil {
		return nil, err
	}
	if len(data) == 0 || len(data) > maxClientIconBytes {
		return nil, fmt.Errorf("%w: size must be between 1 byte and 512 KB", ErrInvalidFaviconImg)
	}

	ct := detectIconContentType(headerContentType, data)
	if ct == "" {
		return nil, fmt.Errorf("%w: unsupported image format", ErrInvalidFaviconImg)
	}
	if isBlankRasterIcon(ct, data) {
		return nil, fmt.Errorf("%w: blank or fully transparent icon rejected", ErrInvalidFaviconImg)
	}

	origin := parsed.Scheme + "://" + parsed.Host
	cacheKey := hashString(origin)
	res := &FaviconResult{
		Data:        data,
		ContentType: ct,
		Source:      "extension",
		Origin:      origin,
	}
	if err := s.writeCache(cacheKey, "extension-sync://"+parsed.Host, res, "extension"); err != nil {
		return nil, err
	}
	return res, nil
}

// DeleteCache removes any cached favicon files for rawURL's origin.
func (s *FaviconService) DeleteCache(rawURL string) error {
	parsed, err := normalizeTargetURL(rawURL)
	if err != nil {
		return err
	}
	origin := parsed.Scheme + "://" + parsed.Host
	cacheKey := hashString(origin)
	if s.iconsDir != "" {
		_ = os.Remove(filepath.Join(s.iconsDir, cacheKey+".bin"))
		_ = os.Remove(filepath.Join(s.iconsDir, cacheKey+".meta.json"))
	}
	return nil
}

// PurgeAll deletes every cached favicon file on disk.
func (s *FaviconService) PurgeAll() error {
	if s.iconsDir == "" {
		return nil
	}
	entries, err := os.ReadDir(s.iconsDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if strings.HasSuffix(name, ".bin") || strings.HasSuffix(name, ".meta.json") {
			_ = os.Remove(filepath.Join(s.iconsDir, name))
		}
	}
	return nil
}

func (s *FaviconService) readCacheEntry(key, origin string) (*FaviconResult, bool) {
	if s.iconsDir == "" {
		return nil, false
	}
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
	data, err := os.ReadFile(binPath)
	if err != nil || len(data) == 0 {
		return nil, false
	}
	// Self-heal previously cached blank/empty placeholder PNGs.
	if isBlankRasterIcon(meta.ContentType, data) {
		_ = os.Remove(binPath)
		_ = os.Remove(metaPath)
		return nil, false
	}
	return &FaviconResult{
		Data:        data,
		ContentType: meta.ContentType,
		Source:      meta.Source,
		Origin:      origin,
	}, true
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
	if err := os.WriteFile(filepath.Join(s.iconsDir, key+".meta.json"), metaBytes, 0o644); err != nil {
		return err
	}
	s.pruneDiskCacheIfNeeded()
	return nil
}

func (s *FaviconService) pruneDiskCacheIfNeeded() {
	if s.iconsDir == "" || maxCachedFaviconEntries <= 0 {
		return
	}
	entries, err := os.ReadDir(s.iconsDir)
	if err != nil {
		return
	}
	type metaFile struct {
		key     string
		modTime time.Time
	}
	var metas []metaFile
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".meta.json") {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		metas = append(metas, metaFile{
			key:     strings.TrimSuffix(e.Name(), ".meta.json"),
			modTime: info.ModTime(),
		})
	}
	if len(metas) <= maxCachedFaviconEntries {
		return
	}
	sort.Slice(metas, func(i, j int) bool {
		return metas[i].modTime.Before(metas[j].modTime)
	})
	excess := len(metas) - maxCachedFaviconEntries
	for i := 0; i < excess; i++ {
		_ = os.Remove(filepath.Join(s.iconsDir, metas[i].key+".bin"))
		_ = os.Remove(filepath.Join(s.iconsDir, metas[i].key+".meta.json"))
	}
}

func detectIconContentType(headerCT string, data []byte) string {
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
	return ""
}

// isBlankRasterIcon rejects completely transparent or uniform solid-white placeholder icons
// so UI cleanly renders a high-contrast monogram badge instead of an empty white box.
func isBlankRasterIcon(ct string, data []byte) bool {
	if ct == "image/x-icon" {
		// If a single-entry ICO embeds a PNG payload, inspect the embedded PNG directly.
		if len(data) >= 22 && data[4] == 1 && data[5] == 0 {
			if pngIdx := bytes.Index(data, []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}); pngIdx >= 0 {
				return isBlankRasterIcon("image/png", data[pngIdx:])
			}
		}
		return false
	}
	if ct != "image/png" && ct != "image/jpeg" && ct != "image/gif" {
		return false
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return false
	}
	bounds := img.Bounds()
	w, h := bounds.Dx(), bounds.Dy()
	if w <= 0 || h <= 0 {
		return true
	}
	stepX := max(1, w/32)
	stepY := max(1, h/32)
	total := 0
	visible := 0
	nonWhiteVisible := 0
	for y := bounds.Min.Y; y < bounds.Max.Y; y += stepY {
		for x := bounds.Min.X; x < bounds.Max.X; x += stepX {
			r, g, b, a := img.At(x, y).RGBA()
			total++
			if (a >> 8) >= 20 {
				visible++
				r8 := (r * 255) / max(uint32(1), a)
				g8 := (g * 255) / max(uint32(1), a)
				b8 := (b * 255) / max(uint32(1), a)
				if r8 < 244 || g8 < 244 || b8 < 244 {
					nonWhiteVisible++
				}
			}
		}
	}
	if total == 0 || visible == 0 {
		return true
	}
	if visible == total && nonWhiteVisible == 0 {
		return true
	}
	return false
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

func hashString(v string) string {
	sum := sha256.Sum256([]byte(v))
	return hex.EncodeToString(sum[:16])
}
