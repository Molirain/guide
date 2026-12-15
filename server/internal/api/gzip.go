package api

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
)

const minAPIGzipBytes = 1024

var apiGzipWriterPool = sync.Pool{
	New: func() any {
		w, _ := gzip.NewWriterLevel(io.Discard, gzip.DefaultCompression)
		return w
	},
}

type bufferedGzipWriter struct {
	gin.ResponseWriter
	status int
	buf    bytes.Buffer
}

func (w *bufferedGzipWriter) WriteHeader(code int) {
	w.status = code
}

func (w *bufferedGzipWriter) WriteHeaderNow() {
	if w.status == 0 {
		w.status = http.StatusOK
	}
}

func (w *bufferedGzipWriter) Write(p []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	return w.buf.Write(p)
}

func (w *bufferedGzipWriter) WriteString(s string) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	return w.buf.WriteString(s)
}

func (w *bufferedGzipWriter) Status() int {
	if w.status == 0 {
		return http.StatusOK
	}
	return w.status
}

func (w *bufferedGzipWriter) Size() int {
	return w.buf.Len()
}

func (w *bufferedGzipWriter) Written() bool {
	return w.status != 0 || w.buf.Len() > 0
}

// GzipAPIMiddleware transparently gzip-compresses JSON API responses >= 1KB when the client accepts gzip.
// Skips WebSocket upgrades, binary favicon endpoints, and non-/api routes (which use pre-compressed webembed).
func GzipAPIMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		reqPath := c.Request.URL.Path
		if !strings.HasPrefix(reqPath, "/api/") || reqPath == "/api/v1/favicon" {
			c.Next()
			return
		}
		if c.GetHeader("Upgrade") != "" || !clientAcceptsGzip(c.GetHeader("Accept-Encoding")) {
			c.Next()
			return
		}

		origWriter := c.Writer
		bw := &bufferedGzipWriter{ResponseWriter: origWriter}
		c.Writer = bw

		c.Next()

		status := bw.status
		if status == 0 {
			status = http.StatusOK
		}
		body := bw.buf.Bytes()
		hdr := origWriter.Header()
		hdr.Add("Vary", "Accept-Encoding")

		shouldCompress := len(body) >= minAPIGzipBytes &&
			status != http.StatusNoContent &&
			status != http.StatusNotModified &&
			hdr.Get("Content-Encoding") == "" &&
			strings.Contains(strings.ToLower(hdr.Get("Content-Type")), "application/json")

		if shouldCompress {
			var compressed bytes.Buffer
			zw := apiGzipWriterPool.Get().(*gzip.Writer)
			zw.Reset(&compressed)
			_, writeErr := zw.Write(body)
			closeErr := zw.Close()
			apiGzipWriterPool.Put(zw)

			if writeErr == nil && closeErr == nil && compressed.Len() < len(body) {
				hdr.Set("Content-Encoding", "gzip")
				hdr.Set("Content-Length", strconv.Itoa(compressed.Len()))
				origWriter.WriteHeader(status)
				_, _ = origWriter.Write(compressed.Bytes())
				return
			}
		}

		if status == http.StatusNoContent || status == http.StatusNotModified {
			hdr.Del("Content-Length")
			origWriter.WriteHeader(status)
			return
		}
		hdr.Set("Content-Length", strconv.Itoa(len(body)))
		origWriter.WriteHeader(status)
		if len(body) > 0 {
			_, _ = origWriter.Write(body)
		}
	}
}

func clientAcceptsGzip(headerVal string) bool {
	for _, part := range strings.Split(headerVal, ",") {
		enc := strings.TrimSpace(part)
		if enc == "" {
			continue
		}
		name := enc
		qVal := ""
		if semi := strings.IndexByte(enc, ';'); semi >= 0 {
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
