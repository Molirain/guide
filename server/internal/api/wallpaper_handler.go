package api

import (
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
	items, cachedAt, err := h.bing.GetWallpapers(c.Request.Context(), forceRefresh)
	if err != nil {
		fail(c, http.StatusBadGateway, "failed to fetch bing wallpapers: "+err.Error())
		return
	}
	ok(c, gin.H{
		"cached_at": cachedAt.Unix(),
		"items":     items,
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
