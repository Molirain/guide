package api

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"

	"focusguide/server/internal/model"
	"focusguide/server/internal/service"
	"focusguide/server/internal/store"
)

var allowedWallpaperMIMEs = map[string]string{
	"image/jpeg": ".jpg",
	"image/png":  ".png",
	"image/webp": ".webp",
	"image/avif": ".avif",
}

type WallpaperHandler struct {
	store         *store.Store
	bing          *service.BingService
	wallpapersDir string
	maxUploadSize int64
}

func NewWallpaperHandler(st *store.Store, bing *service.BingService, wallpapersDir string, maxUploadMB int64) *WallpaperHandler {
	_ = os.MkdirAll(wallpapersDir, 0o755)
	if maxUploadMB <= 0 {
		maxUploadMB = 15
	}
	return &WallpaperHandler{
		store:         st,
		bing:          bing,
		wallpapersDir: wallpapersDir,
		maxUploadSize: maxUploadMB << 20,
	}
}

func (h *WallpaperHandler) ListBing(c *gin.Context) {
	forceRefresh := c.Query("refresh") == "1" || c.Query("refresh") == "true"
	includeMore := c.Query("more") == "1" || c.Query("more") == "true"
	items, cachedAt, hasMoreUpstream, err := h.bing.GetWallpapersWithHistory(c.Request.Context(), forceRefresh, includeMore)
	if err != nil {
		fail(c, http.StatusBadGateway, "failed to fetch bing wallpapers: "+err.Error())
		return
	}
	ok(c, gin.H{
		"cached_at": cachedAt.Unix(),
		"items":     items,
		"has_more":  hasMoreUpstream,
	})
}

func (h *WallpaperHandler) ListLocal(c *gin.Context) {
	items, err := h.store.ListWallpapers(c.Request.Context())
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	ok(c, items)
}

func (h *WallpaperHandler) Upload(c *gin.Context) {
	// Cap total request body to prevent unbounded memory consumption.
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, h.maxUploadSize+1<<20)

	fileHeader, err := c.FormFile("file")
	if err != nil {
		fail(c, http.StatusBadRequest, "missing multipart form field 'file'")
		return
	}
	if fileHeader.Size > h.maxUploadSize {
		fail(c, http.StatusRequestEntityTooLarge, fmt.Sprintf("file exceeds maximum size of %d MB", h.maxUploadSize>>20))
		return
	}

	src, err := fileHeader.Open()
	if err != nil {
		fail(c, http.StatusBadRequest, "unable to read uploaded file")
		return
	}
	defer func() { _ = src.Close() }()

	data, err := io.ReadAll(io.LimitReader(src, h.maxUploadSize+1))
	if err != nil {
		fail(c, http.StatusBadRequest, "failed to read file bytes")
		return
	}
	if int64(len(data)) > h.maxUploadSize {
		fail(c, http.StatusRequestEntityTooLarge, fmt.Sprintf("file exceeds maximum size of %d MB", h.maxUploadSize>>20))
		return
	}
	if len(data) == 0 {
		fail(c, http.StatusBadRequest, "uploaded file is empty")
		return
	}

	detectedMIME := detectWallpaperMIME(data)
	ext, allowed := allowedWallpaperMIMEs[detectedMIME]
	if !allowed {
		fail(c, http.StatusUnsupportedMediaType, "unsupported image type; allowed: jpg, png, webp, avif")
		return
	}

	id := store.NewID()
	filename := id + ext
	destPath := filepath.Join(h.wallpapersDir, filename)
	if err := os.MkdirAll(h.wallpapersDir, 0o755); err != nil {
		fail(c, http.StatusInternalServerError, "failed to prepare wallpaper directory")
		return
	}
	if err := os.WriteFile(destPath, data, 0o644); err != nil {
		fail(c, http.StatusInternalServerError, "failed to save wallpaper file")
		return
	}

	record, err := h.store.CreateWallpaper(c.Request.Context(), model.Wallpaper{
		ID:           id,
		Filename:     filename,
		OriginalName: filepath.Base(fileHeader.Filename),
		MimeType:     detectedMIME,
		SizeBytes:    int64(len(data)),
		URL:          "/uploads/wallpapers/" + filename,
		Source:       "upload",
	})
	if err != nil {
		_ = os.Remove(destPath)
		handleStoreErr(c, err)
		return
	}
	created(c, record)
}

// FavoriteBing downloads a Bing wallpaper image to local storage and saves it under source="bing_favorite".
func (h *WallpaperHandler) FavoriteBing(c *gin.Context) {
	var req struct {
		URL       string `json:"url"`
		UHDURL    string `json:"uhd_url"`
		Title     string `json:"title"`
		Copyright string `json:"copyright"`
		StartDate string `json:"start_date"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid favorite wallpaper payload: "+err.Error())
		return
	}

	primaryURL := strings.TrimSpace(req.UHDURL)
	fallbackURL := strings.TrimSpace(req.URL)
	if primaryURL == "" {
		primaryURL = fallbackURL
	}
	if primaryURL == "" {
		fail(c, http.StatusBadRequest, "url or uhd_url is required")
		return
	}

	// Avoid duplicate local downloads for the same Bing wallpaper.
	if existing, err := h.store.FindWallpaperBySourceURL(c.Request.Context(), primaryURL); err == nil {
		ok(c, existing)
		return
	} else if !errors.Is(err, store.ErrNotFound) {
		handleStoreErr(c, err)
		return
	}
	if fallbackURL != "" && fallbackURL != primaryURL {
		if existing, err := h.store.FindWallpaperBySourceURL(c.Request.Context(), fallbackURL); err == nil {
			ok(c, existing)
			return
		}
	}

	data, err := h.bing.DownloadImage(c.Request.Context(), primaryURL, h.maxUploadSize)
	if err != nil && fallbackURL != "" && fallbackURL != primaryURL {
		data, err = h.bing.DownloadImage(c.Request.Context(), fallbackURL, h.maxUploadSize)
	}
	if err != nil {
		fail(c, http.StatusBadGateway, "failed to download bing wallpaper: "+err.Error())
		return
	}

	detectedMIME := detectWallpaperMIME(data)
	ext, allowed := allowedWallpaperMIMEs[detectedMIME]
	if !allowed {
		fail(c, http.StatusUnsupportedMediaType, "downloaded resource is not a supported image type")
		return
	}

	id := store.NewID()
	filename := id + ext
	destPath := filepath.Join(h.wallpapersDir, filename)
	if err := os.MkdirAll(h.wallpapersDir, 0o755); err != nil {
		fail(c, http.StatusInternalServerError, "failed to prepare wallpaper directory")
		return
	}
	if err := os.WriteFile(destPath, data, 0o644); err != nil {
		fail(c, http.StatusInternalServerError, "failed to save favorited wallpaper file")
		return
	}

	displayName := strings.TrimSpace(req.Title)
	if displayName == "" {
		displayName = strings.TrimSpace(req.Copyright)
	}
	if displayName == "" {
		if strings.TrimSpace(req.StartDate) != "" {
			displayName = "Bing " + strings.TrimSpace(req.StartDate)
		} else {
			displayName = "Bing 壁纸"
		}
	}

	record, err := h.store.CreateWallpaper(c.Request.Context(), model.Wallpaper{
		ID:           id,
		Filename:     filename,
		OriginalName: displayName,
		MimeType:     detectedMIME,
		SizeBytes:    int64(len(data)),
		URL:          "/uploads/wallpapers/" + filename,
		Source:       "bing_favorite",
		SourceURL:    primaryURL,
	})
	if err != nil {
		_ = os.Remove(destPath)
		handleStoreErr(c, err)
		return
	}
	created(c, record)
}

func (h *WallpaperHandler) Delete(c *gin.Context) {
	id := c.Param("id")
	removed, err := h.store.DeleteWallpaper(c.Request.Context(), id)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	safeName := filepath.Base(removed.Filename)
	_ = os.Remove(filepath.Join(h.wallpapersDir, safeName))
	ok(c, gin.H{"id": id, "deleted": true})
}

func (h *WallpaperHandler) ServeFile(c *gin.Context) {
	name := filepath.Base(strings.TrimSpace(c.Param("filename")))
	if name == "" || name == "." || name == "/" {
		fail(c, http.StatusNotFound, "file not found")
		return
	}
	fullPath := filepath.Join(h.wallpapersDir, name)
	if _, err := os.Stat(fullPath); err != nil {
		fail(c, http.StatusNotFound, "wallpaper not found")
		return
	}
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	c.Header("Content-Security-Policy", "default-src 'none'; sandbox")
	c.Header("X-Content-Type-Options", "nosniff")
	c.File(fullPath)
}

func detectWallpaperMIME(data []byte) string {
	sniffed := strings.ToLower(strings.Split(http.DetectContentType(data), ";")[0])
	if _, ok := allowedWallpaperMIMEs[sniffed]; ok {
		return sniffed
	}
	// Check AVIF ISO-BMFF signature: bytes 4..12 contain "ftypavif" or "ftypavis".
	if len(data) >= 12 && string(data[4:8]) == "ftyp" {
		brand := string(data[8:12])
		if brand == "avif" || brand == "avis" {
			return "image/avif"
		}
	}
	return sniffed
}
