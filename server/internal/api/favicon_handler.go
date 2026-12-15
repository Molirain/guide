package api

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/service"
)

type FaviconHandler struct {
	favicon *service.FaviconService
}

func NewFaviconHandler(fav *service.FaviconService) *FaviconHandler {
	return &FaviconHandler{favicon: fav}
}

func (h *FaviconHandler) Get(c *gin.Context) {
	rawURL := c.Query("url")
	if rawURL == "" {
		fail(c, http.StatusBadRequest, "missing query parameter 'url'")
		return
	}
	res, err := h.favicon.Fetch(c.Request.Context(), rawURL)
	if err != nil {
		if errors.Is(err, service.ErrInvalidFaviconURL) {
			fail(c, http.StatusBadRequest, err.Error())
			return
		}
		c.Header("Cache-Control", "no-store")
		fail(c, http.StatusNotFound, "favicon unavailable")
		return
	}
	sum := sha256.Sum256(res.Data)
	etag := `"fav-` + hex.EncodeToString(sum[:10]) + `"`
	c.Header("ETag", etag)
	// Always revalidate via ETag (0-byte 304 when unchanged) while Service Worker serves instantly from local disk.
	// Sandbox CSP prevents untrusted image/svg+xml favicons from executing scripts if opened directly.
	c.Header("Cache-Control", "no-cache")
	c.Header("Content-Security-Policy", "default-src 'none'; sandbox")
	c.Header("X-Content-Type-Options", "nosniff")
	if matchesETag(c.GetHeader("If-None-Match"), etag) {
		c.Status(http.StatusNotModified)
		return
	}
	c.Data(http.StatusOK, res.ContentType, res.Data)
}

// Refresh purges any stale or poisoned disk cache for url's origin and triggers a fresh server-side fetch.
func (h *FaviconHandler) Refresh(c *gin.Context) {
	var req struct {
		URL string `json:"url"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid refresh payload: "+err.Error())
		return
	}
	targetURL := strings.TrimSpace(req.URL)
	if targetURL == "" {
		fail(c, http.StatusBadRequest, "url is required")
		return
	}
	res, err := h.favicon.Refresh(c.Request.Context(), targetURL)
	if err != nil {
		if errors.Is(err, service.ErrInvalidFaviconURL) {
			fail(c, http.StatusBadRequest, err.Error())
			return
		}
		ok(c, gin.H{
			"cached": false,
			"source": "",
		})
		return
	}
	ok(c, gin.H{
		"cached":       true,
		"source":       res.Source,
		"content_type": res.ContentType,
		"size_bytes":   len(res.Data),
	})
}

// PurgeCache deletes all cached favicons on disk so polluted or stale icons can be cleanly re-fetched.
func (h *FaviconHandler) PurgeCache(c *gin.Context) {
	if err := h.favicon.PurgeAll(); err != nil {
		fail(c, http.StatusInternalServerError, "failed to purge favicon cache: "+err.Error())
		return
	}
	ok(c, gin.H{"cleared": true})
}

// CheckMissing returns which bookmark URLs do not yet have a locally cached favicon on disk.
func (h *FaviconHandler) CheckMissing(c *gin.Context) {
	var req struct {
		URLs []string `json:"urls"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid check payload: "+err.Error())
		return
	}
	if len(req.URLs) > 300 {
		req.URLs = req.URLs[:300]
	}
	missing := h.favicon.FilterMissing(req.URLs)
	ok(c, gin.H{
		"missing_urls": missing,
	})
}

// CacheFromClient stores a favicon fetched via the visiting user's browser network into server disk cache.
// Supports either multipart/form-data (url + file) or JSON ({ url, data_url }).
func (h *FaviconHandler) CacheFromClient(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)

	var targetURL string
	var imgBytes []byte
	var contentType string

	ctHeader := strings.ToLower(c.GetHeader("Content-Type"))
	if strings.Contains(ctHeader, "multipart/form-data") {
		targetURL = strings.TrimSpace(c.PostForm("url"))
		fh, err := c.FormFile("file")
		if err != nil {
			fail(c, http.StatusBadRequest, "missing multipart field 'file'")
			return
		}
		f, err := fh.Open()
		if err != nil {
			fail(c, http.StatusBadRequest, "unable to read uploaded icon")
			return
		}
		defer func() { _ = f.Close() }()
		data, err := io.ReadAll(io.LimitReader(f, 512*1024+1))
		if err != nil {
			fail(c, http.StatusBadRequest, "failed to read icon bytes")
			return
		}
		imgBytes = data
		contentType = fh.Header.Get("Content-Type")
	} else {
		var req struct {
			URL     string `json:"url"`
			DataURL string `json:"data_url"`
		}
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, "invalid json payload: "+err.Error())
			return
		}
		targetURL = strings.TrimSpace(req.URL)
		parsedBytes, parsedCT, err := decodeIconDataURL(req.DataURL)
		if err != nil {
			fail(c, http.StatusBadRequest, err.Error())
			return
		}
		imgBytes = parsedBytes
		contentType = parsedCT
	}

	if targetURL == "" {
		fail(c, http.StatusBadRequest, "url is required")
		return
	}

	res, err := h.favicon.StoreClientIcon(targetURL, imgBytes, contentType)
	if err != nil {
		if errors.Is(err, service.ErrInvalidFaviconURL) || errors.Is(err, service.ErrInvalidFaviconImg) {
			fail(c, http.StatusBadRequest, err.Error())
			return
		}
		fail(c, http.StatusInternalServerError, "failed to store favicon cache")
		return
	}
	ok(c, gin.H{
		"cached":       true,
		"content_type": res.ContentType,
		"size_bytes":   len(res.Data),
		"source":       res.Source,
	})
}

func decodeIconDataURL(raw string) ([]byte, string, error) {
	raw = strings.TrimSpace(raw)
	if !strings.HasPrefix(raw, "data:") {
		return nil, "", errors.New("data_url must be a valid data: URI")
	}
	comma := strings.IndexByte(raw, ',')
	if comma < 0 {
		return nil, "", errors.New("malformed data_url")
	}
	meta := raw[5:comma]
	body := raw[comma+1:]
	if !strings.Contains(meta, ";base64") {
		return nil, "", errors.New("data_url must be base64-encoded")
	}
	mime := strings.TrimSpace(strings.Split(meta, ";")[0])
	decoded, err := base64.StdEncoding.DecodeString(body)
	if err != nil {
		return nil, "", errors.New("invalid base64 icon payload")
	}
	return decoded, mime, nil
}
