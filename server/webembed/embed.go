package webembed

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"io/fs"
	"net/http"
	"path"
	"strings"

	"github.com/gin-gonic/gin"
)

//go:embed all:dist
var embeddedFS embed.FS

// DistFS returns the embedded frontend dist filesystem rooted at dist/.
func DistFS() (fs.FS, error) {
	return fs.Sub(embeddedFS, "dist")
}

// RegisterStaticHandler serves embedded frontend static assets with optimal HTTP caching
// (immutable for Vite hashed /assets/*, no-cache+ETag for index.html, no-store for sw.js)
// and falls back to index.html for client-side SPA routes.
func RegisterStaticHandler(r *gin.Engine) {
	distFS, err := DistFS()
	if err != nil {
		return
	}
	RegisterStaticFS(r, distFS)
}

// RegisterStaticFS registers the SPA and static asset routes against an arbitrary fs.FS.
func RegisterStaticFS(r *gin.Engine, distFS fs.FS) {
	etags := buildETagIndex(distFS)
	fileServer := http.FileServer(http.FS(distFS))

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
			serveIndex(c, distFS, etags["index.html"])
			return
		}

		if f, err := distFS.Open(cleanPath); err == nil {
			info, statErr := f.Stat()
			_ = f.Close()
			if statErr == nil && !info.IsDir() {
				applyStaticHeaders(c, cleanPath, etags[cleanPath])
				if etag := etags[cleanPath]; etag != "" && matchesIfNoneMatch(c.GetHeader("If-None-Match"), etag) {
					c.Status(http.StatusNotModified)
					return
				}
				fileServer.ServeHTTP(c.Writer, c.Request)
				return
			}
		}

		// Never fall back to HTML for missing JS/CSS/SW/manifest/asset files.
		if isDirectAssetPath(cleanPath) {
			c.Status(http.StatusNotFound)
			return
		}

		// SPA fallback to index.html
		serveIndex(c, distFS, etags["index.html"])
	})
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

func serveIndex(c *gin.Context, distFS fs.FS, etag string) {
	data, err := fs.ReadFile(distFS, "index.html")
	if err != nil {
		c.String(http.StatusNotFound, "FocusGuide frontend bundle not found")
		return
	}
	c.Header("Cache-Control", "no-cache")
	if etag != "" {
		c.Header("ETag", etag)
		if matchesIfNoneMatch(c.GetHeader("If-None-Match"), etag) {
			c.Status(http.StatusNotModified)
			return
		}
	}
	c.Data(http.StatusOK, "text/html; charset=utf-8", data)
}

func applyStaticHeaders(c *gin.Context, cleanPath, etag string) {
	if etag != "" {
		c.Header("ETag", etag)
	}
	switch {
	case cleanPath == "sw.js":
		// Service Worker script must always be revalidated so new deployments take effect cleanly.
		c.Header("Cache-Control", "no-cache, no-store, must-revalidate")
		c.Header("Service-Worker-Allowed", "/")
	case strings.HasPrefix(cleanPath, "assets/"):
		// Vite emits content-hashed filenames under assets/ -> safe to cache immutably for 1 year.
		c.Header("Cache-Control", "public, max-age=31536000, immutable")
	case cleanPath == "manifest.webmanifest":
		c.Header("Content-Type", "application/manifest+json; charset=utf-8")
		c.Header("Cache-Control", "public, max-age=86400")
	case cleanPath == "favicon.svg":
		c.Header("Cache-Control", "public, max-age=86400")
	default:
		c.Header("Cache-Control", "public, max-age=3600")
	}
}

func buildETagIndex(distFS fs.FS) map[string]string {
	index := make(map[string]string)
	_ = fs.WalkDir(distFS, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d == nil || d.IsDir() {
			return nil
		}
		data, readErr := fs.ReadFile(distFS, p)
		if readErr != nil {
			return nil
		}
		sum := sha256.Sum256(data)
		index[p] = `"` + hex.EncodeToString(sum[:12]) + `"`
		return nil
	})
	return index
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
