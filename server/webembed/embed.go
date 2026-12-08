package webembed

import (
	"embed"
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

// RegisterStaticHandler serves embedded frontend static assets and falls back to
// index.html for client-side SPA routes. Paths under /api/ and /uploads/ are ignored.
func RegisterStaticHandler(r *gin.Engine) {
	distFS, err := DistFS()
	if err != nil {
		return
	}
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
		if cleanPath == "" || cleanPath == "." {
			serveIndex(c, distFS)
			return
		}

		if f, err := distFS.Open(cleanPath); err == nil {
			info, statErr := f.Stat()
			_ = f.Close()
			if statErr == nil && !info.IsDir() {
				fileServer.ServeHTTP(c.Writer, c.Request)
				return
			}
		}

		// SPA fallback to index.html
		serveIndex(c, distFS)
	})
}

func serveIndex(c *gin.Context, distFS fs.FS) {
	data, err := fs.ReadFile(distFS, "index.html")
	if err != nil {
		c.String(http.StatusNotFound, "FocusGuide frontend bundle not found")
		return
	}
	c.Data(http.StatusOK, "text/html; charset=utf-8", data)
}
