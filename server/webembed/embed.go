package webembed

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
)

//go:embed all:dist
var embeddedFS embed.FS

type cachedAsset struct {
	raw         []byte
	gzipped     []byte
	etag        string
	contentType string
}

// DistFS returns the embedded frontend dist filesystem rooted at dist/.
func DistFS() (fs.FS, error) {
	return fs.Sub(embeddedFS, "dist")
}

// RegisterStaticHandler serves embedded frontend static assets with optimal HTTP caching
// (immutable for Vite hashed /assets/*, no-cache+ETag for index.html, no-store for sw.js),
// startup pre-compressed Gzip payloads, and SPA fallback to index.html.
func RegisterStaticHandler(r *gin.Engine) {
	distFS, err := DistFS()
	if err != nil {
		return
	}
	RegisterStaticFS(r, distFS)
}

// RegisterStaticFS registers the SPA and pre-compressed static asset routes against an arbitrary fs.FS.
func RegisterStaticFS(r *gin.Engine, distFS fs.FS) {
	assets := buildAssetCache(distFS)

	r.NoRoute(func(c *gin.Context) {
		reqPath := c.Request.URL.Path
		if strings.HasPrefix(reqPath, "/api/") || strings.HasPrefix(reqPath, "/uploads/") {
			c.JSON(http.StatusNotFound, gin.H{
				"code":    http.StatusNotFound,
				"message": "endpoint not found",
				"data":    nil,
			})
			return
		}

		cleanPath := strings.TrimPrefix(path.Clean(reqPath), "/")
		if cleanPath == "" || cleanPath == "." || cleanPath == "index.html" {
			serveIndexAsset(c, assets)
			return
		}

		if asset, ok := assets[cleanPath]; ok {
			serveCachedAsset(c, cleanPath, asset)
			return
		}

		// Never fall back to HTML for missing JS/CSS/SW/manifest/asset files.
		if isDirectAssetPath(cleanPath) {
			c.Status(http.StatusNotFound)
			return
		}

		// SPA fallback to index.html
		serveIndexAsset(c, assets)
	})
}

func serveIndexAsset(c *gin.Context, assets map[string]cachedAsset) {
	asset, ok := assets["index.html"]
	if !ok {
		c.String(http.StatusNotFound, "FocusGuide frontend bundle not found")
		return
	}
	c.Header("Cache-Control", "no-cache")
	writeAssetBytes(c, asset)
}

func serveCachedAsset(c *gin.Context, cleanPath string, asset cachedAsset) {
	applyStaticHeaders(c, cleanPath)
	writeAssetBytes(c, asset)
}

func writeAssetBytes(c *gin.Context, asset cachedAsset) {
	c.Header("Vary", "Accept-Encoding")
	if asset.etag != "" {
		c.Header("ETag", asset.etag)
		if matchesIfNoneMatch(c.GetHeader("If-None-Match"), asset.etag) {
			c.Status(http.StatusNotModified)
			return
		}
	}

	if len(asset.gzipped) > 0 && acceptsGzip(c.GetHeader("Accept-Encoding")) {
		c.Header("Content-Encoding", "gzip")
		c.Header("Content-Length", strconv.Itoa(len(asset.gzipped)))
		c.Data(http.StatusOK, asset.contentType, asset.gzipped)
		return
	}

	c.Header("Content-Length", strconv.Itoa(len(asset.raw)))
	c.Data(http.StatusOK, asset.contentType, asset.raw)
}

func isDirectAssetPath(cleanPath string) bool {
	if strings.HasPrefix(cleanPath, "assets/") {
		return true
	}
	switch cleanPath {
	case "sw.js", "manifest.webmanifest", "favicon.svg", "favicon.ico", "robots.txt":
		return true
	default:
		return false
	}
}

func applyStaticHeaders(c *gin.Context, cleanPath string) {
	switch {
	case cleanPath == "sw.js":
		// Service Worker script must always be revalidated so new deployments take effect cleanly.
		c.Header("Cache-Control", "no-cache, no-store, must-revalidate")
		c.Header("Service-Worker-Allowed", "/")
	case strings.HasPrefix(cleanPath, "assets/"):
		// Vite emits content-hashed filenames under assets/ -> safe to cache immutably for 1 year.
		c.Header("Cache-Control", "public, max-age=31536000, immutable")
	case cleanPath == "manifest.webmanifest":
		c.Header("Cache-Control", "public, max-age=86400")
	case cleanPath == "favicon.svg":
		c.Header("Cache-Control", "public, max-age=86400")
	default:
		c.Header("Cache-Control", "public, max-age=3600")
	}
}

func buildAssetCache(distFS fs.FS) map[string]cachedAsset {
	index := make(map[string]cachedAsset)
	_ = fs.WalkDir(distFS, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d == nil || d.IsDir() {
			return nil
		}
		data, readErr := fs.ReadFile(distFS, p)
		if readErr != nil {
			return nil
		}
		sum := sha256.Sum256(data)
		etag := `"` + hex.EncodeToString(sum[:12]) + `"`
		ct := detectAssetContentType(p, data)

		var gz []byte
		if isCompressibleAsset(p) && len(data) >= 256 {
			if compressed, ok := precompressGzip(data); ok && len(compressed) < len(data) {
				gz = compressed
			}
		}

		index[p] = cachedAsset{
			raw:         data,
			gzipped:     gz,
			etag:        etag,
			contentType: ct,
		}
		return nil
	})
	return index
}

func precompressGzip(data []byte) ([]byte, bool) {
	var buf bytes.Buffer
	zw, err := gzip.NewWriterLevel(&buf, gzip.BestCompression)
	if err != nil {
		return nil, false
	}
	if _, err := zw.Write(data); err != nil {
		_ = zw.Close()
		return nil, false
	}
	if err := zw.Close(); err != nil {
		return nil, false
	}
	return buf.Bytes(), true
}

func isCompressibleAsset(p string) bool {
	switch strings.ToLower(filepath.Ext(p)) {
	case ".html", ".js", ".mjs", ".css", ".svg", ".json", ".webmanifest", ".txt", ".xml", ".map":
		return true
	default:
		return false
	}
}

func detectAssetContentType(p string, data []byte) string {
	switch strings.ToLower(filepath.Ext(p)) {
	case ".html":
		return "text/html; charset=utf-8"
	case ".js", ".mjs":
		return "application/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	case ".webmanifest":
		return "application/manifest+json; charset=utf-8"
	case ".json":
		return "application/json; charset=utf-8"
	case ".ico":
		return "image/x-icon"
	}
	if byExt := mime.TypeByExtension(filepath.Ext(p)); byExt != "" {
		return byExt
	}
	return http.DetectContentType(data)
}

func acceptsGzip(headerVal string) bool {
	if headerVal == "" {
		return false
	}
	for _, part := range strings.Split(headerVal, ",") {
		enc := strings.TrimSpace(part)
		if enc == "" {
			continue
		}
		semi := strings.IndexByte(enc, ';')
		name := enc
		qVal := ""
		if semi >= 0 {
			name = strings.TrimSpace(enc[:semi])
			qVal = strings.TrimSpace(enc[semi+1:])
		}
		if strings.EqualFold(name, "gzip") {
			if strings.Contains(qVal, "q=0") && !strings.Contains(qVal, "q=0.") {
				return false
			}
			return true
		}
	}
	return false
}

func matchesIfNoneMatch(headerVal, etag string) bool {
	if headerVal == "" || etag == "" {
		return false
	}
	target := strings.TrimPrefix(strings.TrimSpace(etag), "W/")
	for _, part := range strings.Split(headerVal, ",") {
		cand := strings.TrimSpace(part)
		if cand == "*" {
			return true
		}
		if strings.TrimPrefix(cand, "W/") == target {
			return true
		}
	}
	return false
}
