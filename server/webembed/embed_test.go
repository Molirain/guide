package webembed

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/gin-gonic/gin"
)

func TestRegisterStaticFSCacheHeadersAndETag(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()

	largeJS := strings.Repeat("export function focusGuideBundle() { return 'FocusGuide'; }\n", 20)
	mockFS := fstest.MapFS{
		"index.html":           {Data: []byte("<!doctype html><title>FocusGuide</title>" + strings.Repeat(" ", 300))},
		"sw.js":                {Data: []byte("const BUILD_ID = 'test';")},
		"manifest.webmanifest": {Data: []byte(`{"name":"FocusGuide"}`)},
		"assets/app-12345.js":  {Data: []byte(largeJS)},
	}
	RegisterStaticFS(r, mockFS)

	// 1. /sw.js must be no-store + Service-Worker-Allowed: /
	swRec := httptest.NewRecorder()
	r.ServeHTTP(swRec, httptest.NewRequest(http.MethodGet, "/sw.js", nil))
	if swRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for /sw.js, got %d", swRec.Code)
	}
	if !strings.Contains(swRec.Header().Get("Cache-Control"), "no-store") {
		t.Fatalf("expected no-store on /sw.js, got %q", swRec.Header().Get("Cache-Control"))
	}
	if swRec.Header().Get("Service-Worker-Allowed") != "/" {
		t.Fatalf("expected Service-Worker-Allowed: /, got %q", swRec.Header().Get("Service-Worker-Allowed"))
	}

	// 2. /assets/* must be 1-year immutable + ETag / 304 + pre-compressed Gzip
	assetRec := httptest.NewRecorder()
	r.ServeHTTP(assetRec, httptest.NewRequest(http.MethodGet, "/assets/app-12345.js", nil))
	if assetRec.Code != http.StatusOK || assetRec.Body.String() != largeJS {
		t.Fatalf("expected 200 raw asset, got %d", assetRec.Code)
	}
	if !strings.Contains(assetRec.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("expected immutable Cache-Control on /assets/*, got %q", assetRec.Header().Get("Cache-Control"))
	}
	assetETag := assetRec.Header().Get("ETag")
	if assetETag == "" {
		t.Fatalf("expected ETag on /assets/*")
	}

	// Request with Accept-Encoding: gzip receives pre-compressed gzip bytes smaller than raw JS.
	gzReq := httptest.NewRequest(http.MethodGet, "/assets/app-12345.js", nil)
	gzReq.Header.Set("Accept-Encoding", "gzip, deflate, br")
	gzRec := httptest.NewRecorder()
	r.ServeHTTP(gzRec, gzReq)
	if gzRec.Code != http.StatusOK || gzRec.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("expected gzip-encoded static asset, got status=%d encoding=%q", gzRec.Code, gzRec.Header().Get("Content-Encoding"))
	}
	if gzRec.Body.Len() >= len(largeJS) {
		t.Fatalf("expected gzipped asset (%d) to be smaller than raw (%d)", gzRec.Body.Len(), len(largeJS))
	}
	zr, err := gzip.NewReader(bytes.NewReader(gzRec.Body.Bytes()))
	if err != nil {
		t.Fatalf("open gzip reader: %v", err)
	}
	decoded, err := io.ReadAll(zr)
	_ = zr.Close()
	if err != nil || string(decoded) != largeJS {
		t.Fatalf("gzip decoded payload mismatch: err=%v len=%d", err, len(decoded))
	}

	asset304Req := httptest.NewRequest(http.MethodGet, "/assets/app-12345.js", nil)
	asset304Req.Header.Set("If-None-Match", assetETag)
	asset304Rec := httptest.NewRecorder()
	r.ServeHTTP(asset304Rec, asset304Req)
	if asset304Rec.Code != http.StatusNotModified {
		t.Fatalf("expected 304 on matching asset ETag, got %d", asset304Rec.Code)
	}

	// 3. Root / and /index.html both return 200 (NEVER 301 redirect!) with no-cache + ETag -> 304
	for _, p := range []string{"/", "/index.html"} {
		rootRec := httptest.NewRecorder()
		r.ServeHTTP(rootRec, httptest.NewRequest(http.MethodGet, p, nil))
		if rootRec.Code != http.StatusOK || rootRec.Header().Get("Cache-Control") != "no-cache" {
			t.Fatalf("unexpected response for %s: status=%d cc=%q", p, rootRec.Code, rootRec.Header().Get("Cache-Control"))
		}
		rootETag := rootRec.Header().Get("ETag")
		root304Req := httptest.NewRequest(http.MethodGet, p, nil)
		root304Req.Header.Set("If-None-Match", rootETag)
		root304Rec := httptest.NewRecorder()
		r.ServeHTTP(root304Rec, root304Req)
		if root304Rec.Code != http.StatusNotModified {
			t.Fatalf("expected 304 on matching ETag for %s, got %d", p, root304Rec.Code)
		}
	}

	// 4. Missing asset returns 404 instead of SPA HTML fallback
	missingRec := httptest.NewRecorder()
	r.ServeHTTP(missingRec, httptest.NewRequest(http.MethodGet, "/assets/old-deleted.js", nil))
	if missingRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing asset, got %d", missingRec.Code)
	}
}
