package api_test

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/gin-gonic/gin"

	"focusguide/server/internal/api"
	"focusguide/server/internal/auth"
	"focusguide/server/internal/config"
	"focusguide/server/internal/model"
	"focusguide/server/internal/service"
	"focusguide/server/internal/store"
	"focusguide/server/internal/telemetry"
)

// Minimal valid 16x16 colored PNG image bytes (non-blank so blank-icon filter accepts it).
var tinyPNG = mustMakeSolidPNG(16, 16, color.NRGBA{R: 59, G: 103, B: 144, A: 255})

func mustMakeSolidPNG(w, h int, c color.NRGBA) []byte {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.SetNRGBA(x, y, c)
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		panic(err)
	}
	return buf.Bytes()
}

type testEnv struct {
	router  *gin.Engine
	store   *store.Store
	hub     *telemetry.Hub
	bing    *service.BingService
	favicon *service.FaviconService
	cfg     *config.Config
	cancel  context.CancelFunc
}

func setupTestEnv(t *testing.T, adminPassword string) *testEnv {
	t.Helper()
	gin.SetMode(gin.TestMode)

	tmpDir := t.TempDir()
	cfg := &config.Config{
		Host:          "127.0.0.1",
		Port:          "0",
		DataDir:       tmpDir,
		AdminPassword: adminPassword,
		CORSOrigins:   []string{"*"},
		MaxUploadMB:   5,
		GinMode:       gin.TestMode,
	}

	st, err := store.Open(cfg.DBPath())
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	authMgr, err := auth.NewManager(cfg.AdminPassword, "test-secret-key-for-hmac-signing", tmpDir)
	if err != nil {
		t.Fatalf("init auth: %v", err)
	}

	hub := telemetry.NewHub().WithPersistence(st, 365)
	hub.SetBroadcastInterval(50 * time.Millisecond)

	ctx, cancel := context.WithCancel(context.Background())
	go hub.Start(ctx)
	t.Cleanup(cancel)

	bingSvc := service.NewBingService(cfg.CacheDir())
	faviconSvc := service.NewFaviconService(cfg.IconsDir())

	router := api.NewRouter(api.Dependencies{
		Config:    cfg,
		Store:     st,
		Auth:      authMgr,
		Bing:      bingSvc,
		Favicon:   faviconSvc,
		Telemetry: hub,
	})

	return &testEnv{
		router:  router,
		store:   st,
		hub:     hub,
		bing:    bingSvc,
		favicon: faviconSvc,
		cfg:     cfg,
		cancel:  cancel,
	}
}

type envelopeRaw struct {
	Code    int             `json:"code"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data"`
}

func doJSON(t *testing.T, r http.Handler, method, path string, body any, headers map[string]string) (*httptest.ResponseRecorder, envelopeRaw) {
	t.Helper()
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal body: %v", err)
		}
		reader = bytes.NewReader(raw)
	}
	req := httptest.NewRequest(method, path, reader)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)

	var env envelopeRaw
	if strings.Contains(rec.Header().Get("Content-Type"), "application/json") {
		_ = json.Unmarshal(rec.Body.Bytes(), &env)
	}
	return rec, env
}

func TestAuthModesAndGuards(t *testing.T) {
	// 1. Passwordless mode permits direct writes.
	envOpen := setupTestEnv(t, "")
	rec, env := doJSON(t, envOpen.router, http.MethodGet, "/api/v1/auth/status", nil, nil)
	if rec.Code != http.StatusOK || env.Code != 0 {
		t.Fatalf("unexpected auth status: %d %s", rec.Code, rec.Body.String())
	}
	rec, _ = doJSON(t, envOpen.router, http.MethodPost, "/api/v1/todos", map[string]any{"content": "Open mode item"}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 in passwordless mode, got %d", rec.Code)
	}

	// 2. Password mode blocks writes & /nodes until login.
	envAuth := setupTestEnv(t, "s3cr3t-pass")
	rec, _ = doJSON(t, envAuth.router, http.MethodGet, "/api/v1/bookmarks", nil, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected public read bookmarks 200, got %d", rec.Code)
	}
	rec, _ = doJSON(t, envAuth.router, http.MethodPost, "/api/v1/todos", map[string]any{"content": "Blocked"}, nil)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated write, got %d", rec.Code)
	}
	rec, _ = doJSON(t, envAuth.router, http.MethodGet, "/api/v1/nodes", nil, nil)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated /nodes, got %d", rec.Code)
	}

	// Wrong password fails.
	rec, _ = doJSON(t, envAuth.router, http.MethodPost, "/api/v1/auth/login", map[string]string{"password": "wrong"}, nil)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on wrong password, got %d", rec.Code)
	}

	// Correct password issues Bearer token + HttpOnly cookie.
	loginRec, loginEnv := doJSON(t, envAuth.router, http.MethodPost, "/api/v1/auth/login", map[string]string{"password": "s3cr3t-pass"}, nil)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("expected 200 login, got %d", loginRec.Code)
	}
	var loginData struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(loginEnv.Data, &loginData)
	if loginData.Token == "" {
		t.Fatalf("expected non-empty token")
	}

	// Bearer token unlocks write + node list.
	authHdr := map[string]string{"Authorization": "Bearer " + loginData.Token}
	rec, _ = doJSON(t, envAuth.router, http.MethodPost, "/api/v1/todos", map[string]any{"content": "Authorized"}, authHdr)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 with Bearer token, got %d", rec.Code)
	}
	rec, _ = doJSON(t, envAuth.router, http.MethodGet, "/api/v1/nodes", nil, authHdr)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 /nodes with Bearer token, got %d", rec.Code)
	}

	// HttpOnly Cookie also unlocks write.
	var cookieHeader string
	for _, ck := range loginRec.Result().Cookies() {
		if ck.Name == auth.CookieName {
			cookieHeader = ck.Name + "=" + ck.Value
		}
	}
	if cookieHeader == "" {
		t.Fatalf("expected %s cookie from login", auth.CookieName)
	}
	rec, _ = doJSON(t, envAuth.router, http.MethodPost, "/api/v1/todos", map[string]any{"content": "Cookie authorized"}, map[string]string{
		"Cookie": cookieHeader,
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 with auth cookie, got %d", rec.Code)
	}
}

func TestBookmarksFolderReorderAndExportImport(t *testing.T) {
	env := setupTestEnv(t, "")

	// Create folder + link inside folder.
	rec, folderEnv := doJSON(t, env.router, http.MethodPost, "/api/v1/bookmarks", map[string]any{
		"type":  "folder",
		"title": "Design",
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create folder failed: %d %s", rec.Code, rec.Body.String())
	}
	var folder model.Bookmark
	_ = json.Unmarshal(folderEnv.Data, &folder)

	rec, linkEnv := doJSON(t, env.router, http.MethodPost, "/api/v1/bookmarks", map[string]any{
		"type":      "link",
		"title":     "Linear",
		"url":       "https://linear.app",
		"parent_id": folder.ID,
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create child link failed: %d %s", rec.Code, rec.Body.String())
	}
	var link model.Bookmark
	_ = json.Unmarshal(linkEnv.Data, &link)

	// Reorder moves link to root with sort_order 0.
	rec, _ = doJSON(t, env.router, http.MethodPut, "/api/v1/bookmarks/reorder", map[string]any{
		"items": []map[string]any{
			{"id": link.ID, "parent_id": nil, "sort_order": 0},
			{"id": folder.ID, "parent_id": nil, "sort_order": 1},
		},
	}, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("reorder failed: %d %s", rec.Code, rec.Body.String())
	}

	// Self-parent cycle must be rejected with 400.
	rec, _ = doJSON(t, env.router, http.MethodPut, "/api/v1/bookmarks/reorder", map[string]any{
		"items": []map[string]any{
			{"id": folder.ID, "parent_id": folder.ID, "sort_order": 0},
		},
	}, nil)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for circular folder reorder, got %d", rec.Code)
	}

	// Countdowns single-pin exclusivity.
	rec, cd1Env := doJSON(t, env.router, http.MethodPost, "/api/v1/countdowns", map[string]any{
		"title":       "Release 1.0",
		"target_date": "2027-06-01",
		"pinned":      true,
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create countdown failed: %d", rec.Code)
	}
	var cd1 model.Countdown
	_ = json.Unmarshal(cd1Env.Data, &cd1)

	rec, listEnv := doJSON(t, env.router, http.MethodGet, "/api/v1/countdowns", nil, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("list countdowns failed: %d", rec.Code)
	}
	var cds []model.Countdown
	_ = json.Unmarshal(listEnv.Data, &cds)
	pinnedCount := 0
	for _, c := range cds {
		if c.Pinned {
			pinnedCount++
			if c.ID != cd1.ID {
				t.Fatalf("expected newly pinned countdown %s to be active, got %s", cd1.ID, c.ID)
			}
		}
	}
	if pinnedCount != 1 {
		t.Fatalf("expected exactly 1 pinned countdown, got %d", pinnedCount)
	}

	// Export -> modify -> Import round-trip.
	rec, exportEnv := doJSON(t, env.router, http.MethodGet, "/api/v1/export", nil, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("export failed: %d", rec.Code)
	}
	var bundle model.ExportBundle
	if err := json.Unmarshal(exportEnv.Data, &bundle); err != nil {
		t.Fatalf("decode export bundle: %v", err)
	}
	bundle.Config.SiteTitle = "Molirain Start"
	bundle.Config.Theme = "light"
	bundle.Config.Wallpaper.Blur = 18
	bundle.Config.Card.Columns = 8
	bundle.Config.Card.GridMaxWidth = 1040
	bundle.Config.Card.GapX = 28
	bundle.Config.Card.GapY = 32

	rec, importEnv := doJSON(t, env.router, http.MethodPost, "/api/v1/import", bundle, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("import failed: %d %s", rec.Code, rec.Body.String())
	}
	var imported model.ExportBundle
	_ = json.Unmarshal(importEnv.Data, &imported)
	if imported.Config.SiteTitle != "Molirain Start" || imported.Config.Theme != "light" || imported.Config.Wallpaper.Blur != 18 ||
		imported.Config.Card.Columns != 8 || imported.Config.Card.GridMaxWidth != 1040 ||
		imported.Config.Card.GapX != 28 || imported.Config.Card.GapY != 32 {
		t.Fatalf("imported config mismatch: %+v", imported.Config)
	}
}

// roundTripFunc adapts a function into an http.RoundTripper for socket-free HTTP mocking.
type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func httpResp(status int, contentType string, body []byte, req *http.Request) *http.Response {
	hdr := make(http.Header)
	if contentType != "" {
		hdr.Set("Content-Type", contentType)
	}
	return &http.Response{
		StatusCode: status,
		Status:     http.StatusText(status),
		Header:     hdr,
		Body:       io.NopCloser(bytes.NewReader(body)),
		Request:    req,
	}
}

// pipeListener is an in-memory net.Listener using net.Pipe so full HTTP/1.1 + WebSocket
// handshakes run without binding OS TCP sockets.
type pipeListener struct {
	ch     chan net.Conn
	closed chan struct{}
	once   sync.Once
}

func newPipeListener() *pipeListener {
	return &pipeListener{
		ch:     make(chan net.Conn),
		closed: make(chan struct{}),
	}
}

func (l *pipeListener) Accept() (net.Conn, error) {
	select {
	case c := <-l.ch:
		return c, nil
	case <-l.closed:
		return nil, net.ErrClosed
	}
}

func (l *pipeListener) Close() error {
	l.once.Do(func() { close(l.closed) })
	return nil
}

func (l *pipeListener) Addr() net.Addr { return pipeAddr{} }

func (l *pipeListener) DialContext(ctx context.Context, _, _ string) (net.Conn, error) {
	clientConn, serverConn := net.Pipe()
	select {
	case l.ch <- serverConn:
		return clientConn, nil
	case <-l.closed:
		_ = clientConn.Close()
		_ = serverConn.Close()
		return nil, net.ErrClosed
	case <-ctx.Done():
		_ = clientConn.Close()
		_ = serverConn.Close()
		return nil, ctx.Err()
	}
}

type pipeAddr struct{}

func (pipeAddr) Network() string { return "pipe" }
func (pipeAddr) String() string  { return "inmem-pipe" }

func TestBingProxyCacheAndWallpapersAndFavicon(t *testing.T) {
	env := setupTestEnv(t, "")

	// 1. Mock Bing upstream via in-memory RoundTripper and assert 6h cache avoids duplicate requests,
	// while ?more=true loads extended history and merges cleanly.
	var bingHits atomic.Int32
	bingClient := &http.Client{
		Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			if strings.HasPrefix(req.URL.Path, "/th") {
				return httpResp(http.StatusOK, "image/png", tinyPNG, req), nil
			}
			bingHits.Add(1)
			if strings.Contains(req.URL.RawQuery, "idx=7") {
				return httpResp(
					http.StatusOK,
					"application/json",
					[]byte(`{"images":[{"startdate":"20261201","enddate":"20261202","url":"/th?id=OHR.Forest_1920x1080.jpg","urlbase":"/th?id=OHR.Forest","title":"Nordic Forest","copyright":"Forest (© Bing)"}]}`),
					req,
				), nil
			}
			return httpResp(
				http.StatusOK,
				"application/json",
				[]byte(`{"images":[{"startdate":"20261208","enddate":"20261209","url":"/th?id=OHR.Alpine_1920x1080.jpg","urlbase":"/th?id=OHR.Alpine","title":"Alpine Lake","copyright":"Alpine (© Bing)"}]}`),
				req,
			), nil
		}),
	}
	env.bing.WithEndpoint("https://mock.bing.test/HPImageArchive.aspx").WithHTTPClient(bingClient)

	rec, bingEnv := doJSON(t, env.router, http.MethodGet, "/api/v1/bing/wallpapers", nil, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("bing proxy failed: %d %s", rec.Code, rec.Body.String())
	}
	// Second call must hit cache.
	rec2, _ := doJSON(t, env.router, http.MethodGet, "/api/v1/bing/wallpapers", nil, nil)
	if rec2.Code != http.StatusOK || bingHits.Load() != 1 {
		t.Fatalf("expected 1 upstream bing call due to cache, got %d", bingHits.Load())
	}
	var bingData struct {
		Items   []model.BingWallpaper `json:"items"`
		HasMore bool                  `json:"has_more"`
	}
	_ = json.Unmarshal(bingEnv.Data, &bingData)
	if len(bingData.Items) != 1 || !strings.HasPrefix(bingData.Items[0].URL, "https://www.bing.com/") || !bingData.HasMore {
		t.Fatalf("unexpected bing items: %+v (has_more=%v)", bingData.Items, bingData.HasMore)
	}

	// Load more history merges older batch and persists.
	moreRec, moreEnv := doJSON(t, env.router, http.MethodGet, "/api/v1/bing/wallpapers?more=true", nil, nil)
	if moreRec.Code != http.StatusOK {
		t.Fatalf("bing more history failed: %d %s", moreRec.Code, moreRec.Body.String())
	}
	var moreData struct {
		Items   []model.BingWallpaper `json:"items"`
		HasMore bool                  `json:"has_more"`
	}
	_ = json.Unmarshal(moreEnv.Data, &moreData)
	if len(moreData.Items) != 2 || moreData.HasMore {
		t.Fatalf("expected 2 merged bing items with has_more=false, got %d (has_more=%v)", len(moreData.Items), moreData.HasMore)
	}

	// Favorite a Bing wallpaper locally (saved to disk + deduplicated on repeat + blocks non-Bing SSRF).
	favBingRec, favBingEnv := doJSON(t, env.router, http.MethodPost, "/api/v1/wallpapers/favorite-bing", map[string]any{
		"url":        bingData.Items[0].URL,
		"uhd_url":    bingData.Items[0].UHDURL,
		"title":      bingData.Items[0].Title,
		"start_date": bingData.Items[0].StartDate,
	}, nil)
	if favBingRec.Code != http.StatusCreated {
		t.Fatalf("expected 201 favorite bing, got %d %s", favBingRec.Code, favBingRec.Body.String())
	}
	var favWP model.Wallpaper
	_ = json.Unmarshal(favBingEnv.Data, &favWP)
	if favWP.Source != "bing_favorite" || !strings.HasPrefix(favWP.URL, "/uploads/wallpapers/") {
		t.Fatalf("unexpected bing_favorite wallpaper: %+v", favWP)
	}
	// Duplicate favorite returns existing record idempotently.
	favDupRec, favDupEnv := doJSON(t, env.router, http.MethodPost, "/api/v1/wallpapers/favorite-bing", map[string]any{
		"url":     bingData.Items[0].URL,
		"uhd_url": bingData.Items[0].UHDURL,
		"title":   bingData.Items[0].Title,
	}, nil)
	var favDupWP model.Wallpaper
	_ = json.Unmarshal(favDupEnv.Data, &favDupWP)
	if favDupRec.Code != http.StatusOK || favDupWP.ID != favWP.ID {
		t.Fatalf("expected idempotent 200 duplicate favorite, got %d %+v", favDupRec.Code, favDupWP)
	}
	// Non-Bing host must be rejected.
	ssrfRec, _ := doJSON(t, env.router, http.MethodPost, "/api/v1/wallpapers/favorite-bing", map[string]any{
		"url": "https://evil.example.com/pwn.jpg",
	}, nil)
	if ssrfRec.Code != http.StatusBadGateway {
		t.Fatalf("expected non-Bing URL rejection, got %d", ssrfRec.Code)
	}
	// Delete favorited Bing wallpaper cleanly.
	delFavRec, _ := doJSON(t, env.router, http.MethodDelete, "/api/v1/wallpapers/"+favWP.ID, nil, nil)
	if delFavRec.Code != http.StatusOK {
		t.Fatalf("delete favorited bing wallpaper failed: %d", delFavRec.Code)
	}

	// 2. Upload valid PNG wallpaper + serve static + reject invalid MIME + delete.
	var mpBuf bytes.Buffer
	mw := multipart.NewWriter(&mpBuf)
	fw, _ := mw.CreateFormFile("file", "dawn.png")
	_, _ = fw.Write(tinyPNG)
	_ = mw.Close()

	req := httptest.NewRequest(http.MethodPost, "/api/v1/wallpapers/upload", &mpBuf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec = httptest.NewRecorder()
	env.router.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 upload, got %d %s", rec.Code, rec.Body.String())
	}
	var upEnv envelopeRaw
	_ = json.Unmarshal(rec.Body.Bytes(), &upEnv)
	var wp model.Wallpaper
	_ = json.Unmarshal(upEnv.Data, &wp)
	if wp.ID == "" || !strings.HasPrefix(wp.URL, "/uploads/wallpapers/") {
		t.Fatalf("unexpected wallpaper record: %+v", wp)
	}

	// Static file access works.
	staticReq := httptest.NewRequest(http.MethodGet, wp.URL, nil)
	staticRec := httptest.NewRecorder()
	env.router.ServeHTTP(staticRec, staticReq)
	if staticRec.Code != http.StatusOK || !bytes.Equal(staticRec.Body.Bytes(), tinyPNG) {
		t.Fatalf("expected static wallpaper bytes 200, got %d", staticRec.Code)
	}

	// Spoofed text file rejected with 415.
	var badBuf bytes.Buffer
	badW := multipart.NewWriter(&badBuf)
	bfw, _ := badW.CreateFormFile("file", "evil.png")
	_, _ = bfw.Write([]byte("plain text not a png"))
	_ = badW.Close()
	badReq := httptest.NewRequest(http.MethodPost, "/api/v1/wallpapers/upload", &badBuf)
	badReq.Header.Set("Content-Type", badW.FormDataContentType())
	badRec := httptest.NewRecorder()
	env.router.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for non-image upload, got %d", badRec.Code)
	}

	// Delete wallpaper removes DB record and file.
	rec, _ = doJSON(t, env.router, http.MethodDelete, "/api/v1/wallpapers/"+wp.ID, nil, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("delete wallpaper failed: %d", rec.Code)
	}

	// 3. Favicon service acts purely as a local disk cache populated by the browser extension.
	// Uncached origins return 404 immediately without outbound network requests.
	missingReq := httptest.NewRequest(http.MethodGet, "/api/v1/favicon?url=https://nas.example.test:8443/desktop/", nil)
	missingRec := httptest.NewRecorder()
	env.router.ServeHTTP(missingRec, missingReq)
	if missingRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for uncached favicon, got %d", missingRec.Code)
	}

	// Extension uploads favicon via multipart POST /api/v1/favicon/cache.
	var favUpBuf bytes.Buffer
	favMW := multipart.NewWriter(&favUpBuf)
	_ = favMW.WriteField("url", "https://nas.example.test:8443/desktop/")
	ffw, _ := favMW.CreateFormFile("file", "favicon.png")
	_, _ = ffw.Write(tinyPNG)
	_ = favMW.Close()

	favUpReq := httptest.NewRequest(http.MethodPost, "/api/v1/favicon/cache", &favUpBuf)
	favUpReq.Header.Set("Content-Type", favMW.FormDataContentType())
	favUpRec := httptest.NewRecorder()
	env.router.ServeHTTP(favUpRec, favUpReq)
	if favUpRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on extension favicon upload, got %d %s", favUpRec.Code, favUpRec.Body.String())
	}

	// Subsequent GET /api/v1/favicon serves cached PNG with ETag + 304 support.
	cachedRec := httptest.NewRecorder()
	env.router.ServeHTTP(cachedRec, missingReq)
	if cachedRec.Code != http.StatusOK || !bytes.Equal(cachedRec.Body.Bytes(), tinyPNG) {
		t.Fatalf("expected 200 cached PNG from disk, got %d", cachedRec.Code)
	}
	etag := cachedRec.Header().Get("ETag")
	if etag == "" {
		t.Fatalf("expected non-empty ETag on cached favicon")
	}
	notModReq := httptest.NewRequest(http.MethodGet, "/api/v1/favicon?url=https://nas.example.test:8443/", nil)
	notModReq.Header.Set("If-None-Match", etag)
	notModRec := httptest.NewRecorder()
	env.router.ServeHTTP(notModRec, notModReq)
	if notModRec.Code != http.StatusNotModified {
		t.Fatalf("expected 304 Not Modified for matching ETag, got %d", notModRec.Code)
	}

	// CheckMissing reports only uncached origins.
	chkRec, chkEnv := doJSON(t, env.router, http.MethodPost, "/api/v1/favicon/check", map[string]any{
		"urls": []string{"https://nas.example.test:8443/other", "https://uncached.example.com/sub"},
	}, nil)
	if chkRec.Code != http.StatusOK {
		t.Fatalf("favicon check failed: %d %s", chkRec.Code, chkRec.Body.String())
	}
	var chkData struct {
		MissingURLs []string `json:"missing_urls"`
	}
	_ = json.Unmarshal(chkEnv.Data, &chkData)
	if len(chkData.MissingURLs) != 1 || chkData.MissingURLs[0] != "https://uncached.example.com/sub" {
		t.Fatalf("expected only uncached.example.com in missing_urls, got %+v", chkData.MissingURLs)
	}

	// DELETE /api/v1/favicon/cache purges all cached icons cleanly.
	purgeAllRec, _ := doJSON(t, env.router, http.MethodDelete, "/api/v1/favicon/cache", nil, nil)
	if purgeAllRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on DELETE /api/v1/favicon/cache, got %d %s", purgeAllRec.Code, purgeAllRec.Body.String())
	}
	chkAfterPurgeRec, chkAfterPurgeEnv := doJSON(t, env.router, http.MethodPost, "/api/v1/favicon/check", map[string]any{
		"urls": []string{"https://nas.example.test:8443"},
	}, nil)
	if chkAfterPurgeRec.Code != http.StatusOK {
		t.Fatalf("favicon check after purge failed: %d", chkAfterPurgeRec.Code)
	}
	var chkAfter struct {
		MissingURLs []string `json:"missing_urls"`
	}
	_ = json.Unmarshal(chkAfterPurgeEnv.Data, &chkAfter)
	if len(chkAfter.MissingURLs) != 1 {
		t.Fatalf("expected nas.example.test:8443 to be uncached after purge-all, got %+v", chkAfter.MissingURLs)
	}

	// Reject HTML payload disguised as favicon upload.
	badFavRec, _ := doJSON(t, env.router, http.MethodPost, "/api/v1/favicon/cache", map[string]any{
		"url":      "https://bad.example.com",
		"data_url": "data:text/html;base64," + base64.StdEncoding.EncodeToString([]byte("<html>blocked</html>")),
	}, nil)
	if badFavRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for HTML disguised as favicon, got %d", badFavRec.Code)
	}
}

func TestTelemetryHTTPAndWebSocketFlow(t *testing.T) {
	env := setupTestEnv(t, "")

	ln := newPipeListener()
	srv := &http.Server{Handler: env.router}
	go func() { _ = srv.Serve(ln) }()
	t.Cleanup(func() {
		_ = srv.Close()
		_ = ln.Close()
	})
	pipeHTTPClient := &http.Client{
		Transport: &http.Transport{
			DialContext: ln.DialContext,
		},
	}

	// 1. Register a node -> receive generated token.
	rec, createEnv := doJSON(t, env.router, http.MethodPost, "/api/v1/nodes", map[string]any{
		"name":       "Edge-HK-01",
		"group_name": "Asia",
		"region":     "HK 香港",
		"os":         "Debian 12",
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create node failed: %d %s", rec.Code, rec.Body.String())
	}
	var node model.Node
	_ = json.Unmarshal(createEnv.Data, &node)
	if node.ID == "" || len(node.Token) < 32 {
		t.Fatalf("expected generated node token, got %+v", node)
	}

	// 2. Reject invalid token on HTTP report.
	rec, _ = doJSON(t, env.router, http.MethodPost, "/api/v1/agent/report", model.MetricReport{CPUUsage: 10}, map[string]string{
		"Authorization": "Bearer wrong-token",
	})
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on invalid agent token, got %d", rec.Code)
	}

	// 3. Submit HTTP reports with cumulative counters (including reboot reset) + flush to SQLite.
	rec, _ = doJSON(t, env.router, http.MethodPost, "/api/v1/agent/report", model.MetricReport{
		CPUUsage:    42.3,
		CPUCores:    4,
		MemUsed:     4 * 1024 * 1024 * 1024,
		MemTotal:    8 * 1024 * 1024 * 1024,
		DiskUsed:    20 * 1024 * 1024 * 1024,
		DiskTotal:   80 * 1024 * 1024 * 1024,
		NetInSpeed:  10485760,
		NetOutSpeed: 2097152,
		NetTotalIn:  1000000,
		NetTotalOut: 500000,
		Load1:       0.65,
		Uptime:      86400,
		LatencyMs:   29.5,
		OS:          "Debian 12",
		Arch:        "amd64",
	}, map[string]string{
		"Authorization": "Bearer " + node.Token,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on agent report, got %d %s", rec.Code, rec.Body.String())
	}

	// Second report adds +250000 in / +120000 out; then update node group/region via PUT /nodes/:id.
	rec, _ = doJSON(t, env.router, http.MethodPost, "/api/v1/agent/report", model.MetricReport{
		CPUUsage:    44.0,
		MemUsed:     4 * 1024 * 1024 * 1024,
		MemTotal:    8 * 1024 * 1024 * 1024,
		NetInSpeed:  11000000,
		NetOutSpeed: 2200000,
		NetTotalIn:  1250000,
		NetTotalOut: 620000,
		LatencyMs:   30.0,
	}, map[string]string{
		"Authorization": "Bearer " + node.Token,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on second agent report, got %d", rec.Code)
	}

	rec, updEnv := doJSON(t, env.router, http.MethodPut, "/api/v1/nodes/"+node.ID, map[string]any{
		"group_name": "Core",
		"region":     "CN 北京",
		"os":         "Ubuntu 24.04",
	}, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("update node failed: %d %s", rec.Code, rec.Body.String())
	}
	var updatedNode model.Node
	_ = json.Unmarshal(updEnv.Data, &updatedNode)
	if updatedNode.GroupName != "Core" || updatedNode.Region != "CN 北京" || updatedNode.OS != "Ubuntu 24.04" {
		t.Fatalf("unexpected updated node: %+v", updatedNode)
	}

	// Reorder nodes and custom group order via PUT /api/v1/nodes/reorder.
	rec, node2Env := doJSON(t, env.router, http.MethodPost, "/api/v1/nodes", map[string]any{
		"name":       "Alpha-SG",
		"group_name": "Edge",
		"region":     "SG 新加坡",
		"os":         "Alpine 3.21",
	}, nil)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create second node failed: %d", rec.Code)
	}
	var node2 model.Node
	_ = json.Unmarshal(node2Env.Data, &node2)

	rec, reorderEnv := doJSON(t, env.router, http.MethodPut, "/api/v1/nodes/reorder", map[string]any{
		"group_order": []string{"Edge", "Core"},
		"nodes": []map[string]any{
			{"id": node2.ID, "group_name": "Edge", "sort_order": 0},
			{"id": node.ID, "group_name": "Core", "sort_order": 1},
		},
	}, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("reorder nodes failed: %d %s", rec.Code, rec.Body.String())
	}
	_ = reorderEnv
	snapRec, snapEnv := doJSON(t, env.router, http.MethodGet, "/api/v1/telemetry/snapshot", nil, nil)
	if snapRec.Code != http.StatusOK {
		t.Fatalf("snapshot after reorder failed: %d", snapRec.Code)
	}
	var snapAfter model.TelemetryBroadcast
	_ = json.Unmarshal(snapEnv.Data, &snapAfter)
	if len(snapAfter.GroupOrder) != 2 || snapAfter.GroupOrder[0] != "Edge" || len(snapAfter.Nodes) < 2 || snapAfter.Nodes[0].ID != node2.ID {
		t.Fatalf("expected Edge group first and node2 first, got group_order=%v first=%+v", snapAfter.GroupOrder, snapAfter.Nodes)
	}
	// Clean up extra node2 so downstream WebSocket assertions still observe 1 node cleanly.
	_, _ = doJSON(t, env.router, http.MethodDelete, "/api/v1/nodes/"+node2.ID, nil, nil)

	// Flush accumulated metrics to SQLite and query /telemetry/nodes/:id/metrics.
	if err := env.hub.FlushMetrics(context.Background()); err != nil {
		t.Fatalf("FlushMetrics failed: %v", err)
	}
	metricsRec, metricsEnv := doJSON(t, env.router, http.MethodGet, "/api/v1/telemetry/nodes/"+node.ID+"/metrics?range=24h&uptime_range=24h", nil, nil)
	if metricsRec.Code != http.StatusOK {
		t.Fatalf("node metrics failed: %d %s", metricsRec.Code, metricsRec.Body.String())
	}
	var metricsResp model.NodeMetricsResponse
	if err := json.Unmarshal(metricsEnv.Data, &metricsResp); err != nil {
		t.Fatalf("unmarshal node metrics: %v", err)
	}
	if metricsResp.Traffic.TotalIn != 250000 || metricsResp.Traffic.TotalOut != 120000 {
		t.Fatalf("expected traffic delta 250000/120000, got %+v", metricsResp.Traffic)
	}
	if len(metricsResp.UptimeBuckets) != 24 || len(metricsResp.Series) == 0 || metricsResp.UptimePct <= 0 {
		t.Fatalf("unexpected metrics response: buckets=%d series=%d uptime=%.1f",
			len(metricsResp.UptimeBuckets), len(metricsResp.Series), metricsResp.UptimePct)
	}

	// 4. Push second metric over Agent WebSocket (/api/v1/agent/ws).
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	agentConn, _, err := websocket.Dial(ctx, "ws://inmem/api/v1/agent/ws?token="+node.Token, &websocket.DialOptions{
		HTTPClient: pipeHTTPClient,
	})
	if err != nil {
		t.Fatalf("dial agent ws: %v", err)
	}
	payload, _ := json.Marshal(model.MetricReport{
		CPUUsage:    55.0,
		MemUsed:     4 * 1024 * 1024 * 1024,
		MemTotal:    8 * 1024 * 1024 * 1024,
		NetInSpeed:  12582912,
		NetOutSpeed: 3145728,
		LatencyMs:   31.0,
	})
	if err := agentConn.Write(ctx, websocket.MessageText, payload); err != nil {
		t.Fatalf("write agent ws frame: %v", err)
	}
	_ = agentConn.Close(websocket.StatusNormalClosure, "done")

	// Give the server a brief moment to ingest the WS frame.
	time.Sleep(40 * time.Millisecond)

	// 5. Frontend subscribes to /api/v1/ws/telemetry and receives live snapshot + history.
	subConn, _, err := websocket.Dial(ctx, "ws://inmem/api/v1/ws/telemetry", &websocket.DialOptions{
		HTTPClient: pipeHTTPClient,
	})
	if err != nil {
		t.Fatalf("dial telemetry ws: %v", err)
	}
	defer func() { _ = subConn.Close(websocket.StatusNormalClosure, "bye") }()

	_, msg, err := subConn.Read(ctx)
	if err != nil {
		t.Fatalf("read telemetry ws snapshot: %v", err)
	}
	var snap model.TelemetryBroadcast
	if err := json.Unmarshal(msg, &snap); err != nil {
		t.Fatalf("unmarshal telemetry broadcast: %v", err)
	}
	if snap.Type != "telemetry_snapshot" || snap.Summary.OnlineNodes != 1 || len(snap.Nodes) != 1 {
		t.Fatalf("unexpected telemetry snapshot: %+v", snap)
	}
	if snap.Nodes[0].Latest == nil || snap.Nodes[0].Latest.CPUUsage != 55.0 || len(snap.Nodes[0].History) < 2 {
		t.Fatalf("expected latest CPU 55.0 and >=2 history samples, got %+v", snap.Nodes[0])
	}

	// 6. Embedded SPA fallback serves HTML at root with ETag/304 and 404 JSON on unknown API paths.
	rootRec := httptest.NewRecorder()
	env.router.ServeHTTP(rootRec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rootRec.Code != http.StatusOK || !strings.Contains(rootRec.Body.String(), "FocusGuide") {
		t.Fatalf("expected embedded placeholder HTML at /, got %d", rootRec.Code)
	}
	if rootETag := rootRec.Header().Get("ETag"); rootETag != "" {
		req304 := httptest.NewRequest(http.MethodGet, "/", nil)
		req304.Header.Set("If-None-Match", rootETag)
		rec304 := httptest.NewRecorder()
		env.router.ServeHTTP(rec304, req304)
		if rec304.Code != http.StatusNotModified {
			t.Fatalf("expected 304 Not Modified for / with matching ETag %s, got %d", rootETag, rec304.Code)
		}
	}
	notFoundRec, _ := doJSON(t, env.router, http.MethodGet, "/api/v1/nonexistent", nil, nil)
	if notFoundRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 JSON on unknown api route, got %d", notFoundRec.Code)
	}
}

func TestBootstrapETagRevisionAndWSDataSync(t *testing.T) {
	env := setupTestEnv(t, "")
	env.bing.WithHTTPClient(&http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			return httpResp(http.StatusOK, "application/json", []byte(`{"images":[{"startdate":"20261215","url":"/th?id=OHR.Test_ZH-CN_1920x1080.jpg","urlbase":"/th?id=OHR.Test_ZH-CN","title":"Test","copyright":"Test"}]}`), r), nil
		}),
	})

	// 1. Initial GET /api/v1/bootstrap returns 200 + ETag + revision >= 1.
	rec1, env1 := doJSON(t, env.router, http.MethodGet, "/api/v1/bootstrap", nil, nil)
	if rec1.Code != http.StatusOK {
		t.Fatalf("bootstrap initial failed: %d %s", rec1.Code, rec1.Body.String())
	}
	etag1 := rec1.Header().Get("ETag")
	if etag1 == "" {
		t.Fatalf("expected non-empty ETag on /api/v1/bootstrap")
	}
	if cc := rec1.Header().Get("Cache-Control"); cc != "no-cache" {
		t.Fatalf("expected Cache-Control: no-cache, got %q", cc)
	}
	var boot1 struct {
		Revision int64 `json:"revision"`
	}
	if err := json.Unmarshal(env1.Data, &boot1); err != nil || boot1.Revision < 1 {
		t.Fatalf("unexpected bootstrap payload: rev=%d err=%v", boot1.Revision, err)
	}

	// 2. Conditional GET with matching If-None-Match must return 304 Not Modified with empty body.
	rec304, _ := doJSON(t, env.router, http.MethodGet, "/api/v1/bootstrap", nil, map[string]string{
		"If-None-Match": etag1,
	})
	if rec304.Code != http.StatusNotModified || rec304.Body.Len() != 0 {
		t.Fatalf("expected 304 empty body for matching ETag, got status=%d len=%d", rec304.Code, rec304.Body.Len())
	}

	// 3. Connect WebSocket client, mutate a bookmark, and verify real-time data_sync push + ETag invalidation.
	pl := newPipeListener()
	srv := &http.Server{Handler: env.router}
	go func() { _ = srv.Serve(pl) }()
	defer func() {
		_ = srv.Close()
		_ = pl.Close()
	}()
	pipeHTTPClient := &http.Client{
		Transport: &http.Transport{DialContext: pl.DialContext},
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	subConn, _, err := websocket.Dial(ctx, "ws://inmem/api/v1/ws/telemetry", &websocket.DialOptions{
		HTTPClient: pipeHTTPClient,
	})
	if err != nil {
		t.Fatalf("dial telemetry ws: %v", err)
	}
	defer func() { _ = subConn.Close(websocket.StatusNormalClosure, "bye") }()

	// Drain initial telemetry_snapshot frame.
	if _, _, err := subConn.Read(ctx); err != nil {
		t.Fatalf("read initial ws snapshot: %v", err)
	}

	// Trigger a bookmark mutation -> bumps revision and pushes data_sync over WS.
	bmRec, _ := doJSON(t, env.router, http.MethodPost, "/api/v1/bookmarks", map[string]any{
		"type":  "link",
		"title": "Sync Test",
		"url":   "https://example.org",
	}, nil)
	if bmRec.Code != http.StatusCreated {
		t.Fatalf("create bookmark failed: %d %s", bmRec.Code, bmRec.Body.String())
	}

	// Read frames until we see data_sync (skipping any periodic telemetry_snapshot).
	var syncMsg struct {
		Type     string `json:"type"`
		Revision int64  `json:"revision"`
		Scope    string `json:"scope"`
	}
	for i := 0; i < 4; i++ {
		_, raw, readErr := subConn.Read(ctx)
		if readErr != nil {
			t.Fatalf("waiting for data_sync ws event: %v", readErr)
		}
		var probe struct {
			Type string `json:"type"`
		}
		_ = json.Unmarshal(raw, &probe)
		if probe.Type == "data_sync" {
			_ = json.Unmarshal(raw, &syncMsg)
			break
		}
	}
	if syncMsg.Type != "data_sync" || syncMsg.Scope != "bookmarks" || syncMsg.Revision <= boot1.Revision {
		t.Fatalf("unexpected data_sync ws frame: %+v (prev rev=%d)", syncMsg, boot1.Revision)
	}

	// 4. Re-requesting bootstrap with old ETag now returns 200 OK with bumped revision and new ETag.
	rec2, env2 := doJSON(t, env.router, http.MethodGet, "/api/v1/bootstrap", nil, map[string]string{
		"If-None-Match": etag1,
	})
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 after mutation with stale ETag, got %d", rec2.Code)
	}
	etag2 := rec2.Header().Get("ETag")
	if etag2 == "" || etag2 == etag1 {
		t.Fatalf("expected new ETag after mutation, old=%q new=%q", etag1, etag2)
	}
	var boot2 struct {
		Revision int64 `json:"revision"`
	}
	_ = json.Unmarshal(env2.Data, &boot2)
	if boot2.Revision != syncMsg.Revision {
		t.Fatalf("expected bootstrap revision %d to match WS data_sync %d", boot2.Revision, syncMsg.Revision)
	}
}

func TestSecurityHardeningAndGzipAPI(t *testing.T) {
	// 1. Wildcard CORS must NOT reflect arbitrary Origin with Allow-Credentials: true.
	env := setupTestEnv(t, "strong-secret-pass")
	evilReq := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	evilReq.Header.Set("Origin", "https://evil.example.com")
	evilRec := httptest.NewRecorder()
	env.router.ServeHTTP(evilRec, evilReq)
	if evilRec.Header().Get("Access-Control-Allow-Credentials") == "true" {
		t.Fatalf("wildcard CORS must never grant Allow-Credentials to arbitrary Origin")
	}
	if evilRec.Header().Get("X-Content-Type-Options") != "nosniff" || evilRec.Header().Get("X-Frame-Options") != "SAMEORIGIN" {
		t.Fatalf("missing baseline security headers: %+v", evilRec.Header())
	}

	// 2. Reject cross-origin WebSocket connection to /api/v1/ws/telemetry.
	wsEvilReq := httptest.NewRequest(http.MethodGet, "/api/v1/ws/telemetry", nil)
	wsEvilReq.Host = "guide.example.com"
	wsEvilReq.Header.Set("Origin", "https://evil.example.com")
	wsEvilRec := httptest.NewRecorder()
	env.router.ServeHTTP(wsEvilRec, wsEvilReq)
	if wsEvilRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for cross-origin WS, got %d", wsEvilRec.Code)
	}

	// 3. Login works, logout revokes the issued token immediately, and >10 failures trigger 429 rate-limit.
	loginRec, loginEnv := doJSON(t, env.router, http.MethodPost, "/api/v1/auth/login", map[string]any{
		"password": "strong-secret-pass",
	}, nil)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login failed: %d", loginRec.Code)
	}
	var loginData struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(loginEnv.Data, &loginData)
	authHeaders := map[string]string{"Authorization": "Bearer " + loginData.Token}

	// Reject javascript: XSS bookmark URL.
	xssRec, _ := doJSON(t, env.router, http.MethodPost, "/api/v1/bookmarks", map[string]any{
		"type":  "link",
		"title": "Bad",
		"url":   "javascript:alert(1)",
	}, authHeaders)
	if xssRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 rejecting javascript: bookmark URL, got %d", xssRec.Code)
	}

	// Logout revokes token -> reusing it must return 401.
	logoutRec, _ := doJSON(t, env.router, http.MethodPost, "/api/v1/auth/logout", nil, authHeaders)
	if logoutRec.Code != http.StatusOK {
		t.Fatalf("logout failed: %d", logoutRec.Code)
	}
	afterLogoutRec, _ := doJSON(t, env.router, http.MethodPost, "/api/v1/todos", map[string]any{
		"type": "todo", "content": "should fail",
	}, authHeaders)
	if afterLogoutRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected revoked token to fail with 401 after logout, got %d", afterLogoutRec.Code)
	}

	// Trigger login rate limit (>10 failed attempts from same IP -> 429).
	for i := 0; i < 10; i++ {
		r, _ := doJSON(t, env.router, http.MethodPost, "/api/v1/auth/login", map[string]any{"password": "wrong"}, nil)
		if r.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401 on wrong attempt %d, got %d", i+1, r.Code)
		}
	}
	rlRec, _ := doJSON(t, env.router, http.MethodPost, "/api/v1/auth/login", map[string]any{"password": "wrong"}, nil)
	if rlRec.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 after 10 failed login attempts, got %d", rlRec.Code)
	}

	// 4. API Gzip middleware compresses large JSON payloads (e.g. /api/v1/bootstrap) cleanly.
	envOpen := setupTestEnv(t, "")
	gzReq := httptest.NewRequest(http.MethodGet, "/api/v1/bootstrap", nil)
	gzReq.Header.Set("Accept-Encoding", "gzip")
	gzRec := httptest.NewRecorder()
	envOpen.router.ServeHTTP(gzRec, gzReq)
	if gzRec.Code != http.StatusOK || gzRec.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("expected gzipped /api/v1/bootstrap response, got status=%d encoding=%q", gzRec.Code, gzRec.Header().Get("Content-Encoding"))
	}
	zr, err := gzip.NewReader(bytes.NewReader(gzRec.Body.Bytes()))
	if err != nil {
		t.Fatalf("decompress api gzip: %v", err)
	}
	decoded, err := io.ReadAll(zr)
	_ = zr.Close()
	if err != nil || !strings.Contains(string(decoded), `"revision"`) {
		t.Fatalf("unexpected decoded bootstrap JSON: err=%v", err)
	}

	// 5. PRIVATE_MODE blocks unauthenticated read endpoints and hides private data in /bootstrap.
	gin.SetMode(gin.TestMode)
	privDir := t.TempDir()
	privCfg := &config.Config{
		Host: "127.0.0.1", Port: "0", DataDir: privDir,
		AdminPassword: "priv-password", PrivateMode: true,
		CORSOrigins: []string{"https://guide.example.com"}, MaxUploadMB: 5, GinMode: gin.TestMode,
	}
	privStore, err := store.Open(privCfg.DBPath())
	if err != nil {
		t.Fatalf("open priv store: %v", err)
	}
	defer func() { _ = privStore.Close() }()
	privAuth, _ := auth.NewManager(privCfg.AdminPassword, "", privDir)
	privHub := telemetry.NewHub()
	privRouter := api.NewRouter(api.Dependencies{
		Config: privCfg, Store: privStore, Auth: privAuth,
		Bing: service.NewBingService(privCfg.CacheDir()),
		Favicon: service.NewFaviconService(privCfg.IconsDir()),
		Telemetry: privHub,
	})

	bmPrivRec, _ := doJSON(t, privRouter, http.MethodGet, "/api/v1/bookmarks", nil, nil)
	if bmPrivRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated /bookmarks in PRIVATE_MODE, got %d", bmPrivRec.Code)
	}
	bootPrivRec, bootPrivEnv := doJSON(t, privRouter, http.MethodGet, "/api/v1/bootstrap", nil, nil)
	if bootPrivRec.Code != http.StatusOK {
		t.Fatalf("expected 200 login shell on /bootstrap in PRIVATE_MODE, got %d", bootPrivRec.Code)
	}
	var bootPriv struct {
		Bookmarks  []model.Bookmark `json:"bookmarks"`
		AuthStatus struct {
			PrivateMode   bool `json:"private_mode"`
			Authenticated bool `json:"authenticated"`
		} `json:"auth_status"`
	}
	_ = json.Unmarshal(bootPrivEnv.Data, &bootPriv)
	if !bootPriv.AuthStatus.PrivateMode || bootPriv.AuthStatus.Authenticated || len(bootPriv.Bookmarks) != 0 {
		t.Fatalf("expected locked private bootstrap payload with 0 bookmarks, got %+v", bootPriv)
	}

	// 6. Dynamic favicon_allow_hosts saved via PUT /api/v1/config normalizes URLs & hot-updates FaviconService.
	cfgUpdate := model.DefaultAppConfig()
	cfgUpdate.FaviconAllowHosts = []string{"https://Vault.SVC.Molirain.com:8443/", "*.internal.test", "bad host!!", "*"}
	cfgRec, cfgEnv := doJSON(t, envOpen.router, http.MethodPut, "/api/v1/config", cfgUpdate, nil)
	if cfgRec.Code != http.StatusOK {
		t.Fatalf("update config allowlist failed: %d %s", cfgRec.Code, cfgRec.Body.String())
	}
	var savedCfg model.AppConfig
	_ = json.Unmarshal(cfgEnv.Data, &savedCfg)
	if len(savedCfg.FaviconAllowHosts) != 2 || savedCfg.FaviconAllowHosts[0] != "vault.svc.molirain.com" || savedCfg.FaviconAllowHosts[1] != "*.internal.test" {
		t.Fatalf("unexpected normalized favicon_allow_hosts: %+v", savedCfg.FaviconAllowHosts)
	}
}

func TestPlansCRUDPriorityTimeSortingAndBackup(t *testing.T) {
	env := setupTestEnv(t, "")

	// 1. Validation: reject invalid date/time/priority/category.
	badRec, _ := doJSON(t, env.router, http.MethodPost, "/api/v1/plans", map[string]any{
		"title":    "Bad Date",
		"due_date": "2026/12/20",
	}, nil)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid due_date, got %d", badRec.Code)
	}
	badTimeRec, _ := doJSON(t, env.router, http.MethodPost, "/api/v1/plans", map[string]any{
		"title":    "Bad Time",
		"due_date": "2026-12-20",
		"due_time": "25:99",
	}, nil)
	if badTimeRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid due_time, got %d", badTimeRec.Code)
	}

	// 2. Create plans in intentionally scrambled order to test priority + shortest time sorting.
	createPlan := func(payload map[string]any) model.Plan {
		rec, resp := doJSON(t, env.router, http.MethodPost, "/api/v1/plans", payload, nil)
		if rec.Code != http.StatusCreated {
			t.Fatalf("create plan failed: %d %s", rec.Code, rec.Body.String())
		}
		var p model.Plan
		_ = json.Unmarshal(resp.Data, &p)
		return p
	}

	pNoDateHigh := createPlan(map[string]any{"title": "高优无期限", "category": "task", "priority": "high"})
	pHighAllDay := createPlan(map[string]any{"title": "高优全天", "category": "homework", "priority": "high", "due_date": "2026-12-20"})
	pHighLate := createPlan(map[string]any{"title": "高优晚场", "category": "exam", "priority": "high", "due_date": "2026-12-20", "due_time": "19:00"})
	pHighEarly := createPlan(map[string]any{"title": "高优早场", "category": "exam", "priority": "high", "due_date": "2026-12-20", "due_time": "09:30", "notes": "教三 201"})
	pUrgentFar := createPlan(map[string]any{"title": "紧急远期", "category": "exam", "priority": "urgent", "due_date": "2027-01-10"})
	pDefaultMed := createPlan(map[string]any{"title": "默认中优", "due_date": "2026-12-18"})

	if pDefaultMed.Priority != "medium" || pDefaultMed.Category != "task" {
		t.Fatalf("expected default medium/task, got %s/%s", pDefaultMed.Priority, pDefaultMed.Category)
	}

	listRec, listEnv := doJSON(t, env.router, http.MethodGet, "/api/v1/plans", nil, nil)
	if listRec.Code != http.StatusOK {
		t.Fatalf("list plans failed: %d", listRec.Code)
	}
	var listed []model.Plan
	_ = json.Unmarshal(listEnv.Data, &listed)
	wantOrder := []string{pUrgentFar.ID, pHighEarly.ID, pHighLate.ID, pHighAllDay.ID, pNoDateHigh.ID, pDefaultMed.ID}
	if len(listed) != len(wantOrder) {
		t.Fatalf("expected %d plans, got %d", len(wantOrder), len(listed))
	}
	for i, wantID := range wantOrder {
		if listed[i].ID != wantID {
			t.Fatalf("order mismatch at index %d: got %q (%s), want %q", i, listed[i].ID, listed[i].Title, wantID)
		}
	}

	// 3. Clearing due_date must also clear due_time; completing moves item to bottom and sets completed_at.
	updRec, updEnv := doJSON(t, env.router, http.MethodPut, "/api/v1/plans/"+pHighEarly.ID, map[string]any{
		"due_date":  "",
		"completed": true,
	}, nil)
	if updRec.Code != http.StatusOK {
		t.Fatalf("update plan failed: %d %s", updRec.Code, updRec.Body.String())
	}
	var updated model.Plan
	_ = json.Unmarshal(updEnv.Data, &updated)
	if updated.DueDate != "" || updated.DueTime != "" || !updated.Completed || updated.CompletedAt == 0 {
		t.Fatalf("unexpected updated plan state: %+v", updated)
	}

	// 4. Bootstrap includes plans array.
	bootRec, bootEnv := doJSON(t, env.router, http.MethodGet, "/api/v1/bootstrap", nil, nil)
	if bootRec.Code != http.StatusOK {
		t.Fatalf("bootstrap failed: %d", bootRec.Code)
	}
	var boot struct {
		Plans []model.Plan `json:"plans"`
	}
	_ = json.Unmarshal(bootEnv.Data, &boot)
	if len(boot.Plans) != len(wantOrder) {
		t.Fatalf("expected %d plans in bootstrap, got %d", len(wantOrder), len(boot.Plans))
	}

	// 5. Clear completed removes only completed plans.
	clearRec, clearEnv := doJSON(t, env.router, http.MethodDelete, "/api/v1/plans/completed", nil, nil)
	if clearRec.Code != http.StatusOK {
		t.Fatalf("clear completed failed: %d %s", clearRec.Code, clearRec.Body.String())
	}
	var clearRes struct {
		DeletedCount int64 `json:"deleted_count"`
	}
	_ = json.Unmarshal(clearEnv.Data, &clearRes)
	if clearRes.DeletedCount != 1 {
		t.Fatalf("expected deleted_count=1, got %d", clearRes.DeletedCount)
	}

	// 6. Export/Import preserves plans; importing legacy v1 bundle without plans field does not wipe plans.
	expRec, expEnv := doJSON(t, env.router, http.MethodGet, "/api/v1/export", nil, nil)
	if expRec.Code != http.StatusOK {
		t.Fatalf("export failed: %d", expRec.Code)
	}
	var exported model.ExportBundle
	_ = json.Unmarshal(expEnv.Data, &exported)
	if len(exported.Plans) != len(wantOrder)-1 {
		t.Fatalf("expected %d exported plans, got %d", len(wantOrder)-1, len(exported.Plans))
	}

	legacyImport := map[string]any{
		"version":    1,
		"config":     exported.Config,
		"bookmarks":  exported.Bookmarks,
		"todos":      exported.Todos,
		"countdowns": exported.Countdowns,
	}
	impRec, _ := doJSON(t, env.router, http.MethodPost, "/api/v1/import", legacyImport, nil)
	if impRec.Code != http.StatusOK {
		t.Fatalf("legacy v1 import failed: %d %s", impRec.Code, impRec.Body.String())
	}
	afterLegacyRec, afterLegacyEnv := doJSON(t, env.router, http.MethodGet, "/api/v1/plans", nil, nil)
	if afterLegacyRec.Code != http.StatusOK {
		t.Fatalf("list plans after legacy import failed: %d", afterLegacyRec.Code)
	}
	var afterLegacy []model.Plan
	_ = json.Unmarshal(afterLegacyEnv.Data, &afterLegacy)
	if len(afterLegacy) != len(exported.Plans) {
		t.Fatalf("legacy import without plans field should preserve existing plans, got %d", len(afterLegacy))
	}
}

func TestFaviconPureCacheBlankGuardAndWSBroadcast(t *testing.T) {
	env := setupTestEnv(t, "")
	blankTransparentPNG := mustMakeSolidPNG(16, 16, color.NRGBA{R: 0, G: 0, B: 0, A: 0})
	blankWhitePNG := mustMakeSolidPNG(16, 16, color.NRGBA{R: 255, G: 255, B: 255, A: 255})

	// 1. Blank transparent & solid-white PNG uploads are rejected with 400.
	for _, sample := range [][]byte{blankTransparentPNG, blankWhitePNG} {
		rec, _ := doJSON(t, env.router, http.MethodPost, "/api/v1/favicon/cache", map[string]any{
			"url":      "https://blank-cas.example.edu/login",
			"data_url": "data:image/png;base64," + base64.StdEncoding.EncodeToString(sample),
		}, nil)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 rejecting blank icon upload, got %d %s", rec.Code, rec.Body.String())
		}
	}

	// 2. Connect WebSocket client and verify POST /api/v1/favicon/cache pushes live favicon_updated event.
	pl := newPipeListener()
	srv := &http.Server{Handler: env.router}
	go func() { _ = srv.Serve(pl) }()
	defer func() {
		_ = srv.Close()
		_ = pl.Close()
	}()
	pipeHTTPClient := &http.Client{
		Transport: &http.Transport{DialContext: pl.DialContext},
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	subConn, _, err := websocket.Dial(ctx, "ws://inmem/api/v1/ws/telemetry", &websocket.DialOptions{
		HTTPClient: pipeHTTPClient,
	})
	if err != nil {
		t.Fatalf("dial ws: %v", err)
	}
	defer func() { _ = subConn.Close(websocket.StatusNormalClosure, "bye") }()

	// Drain initial telemetry_snapshot frame.
	if _, _, err := subConn.Read(ctx); err != nil {
		t.Fatalf("read initial ws snapshot: %v", err)
	}

	upRec, _ := doJSON(t, env.router, http.MethodPost, "/api/v1/favicon/cache", map[string]any{
		"url":      "https://nas.svc.example.com:8443/desktop/?os=ugospro",
		"data_url": "data:image/png;base64," + base64.StdEncoding.EncodeToString(tinyPNG),
	}, nil)
	if upRec.Code != http.StatusOK {
		t.Fatalf("expected 200 uploading valid icon, got %d %s", upRec.Code, upRec.Body.String())
	}

	var favMsg struct {
		Type   string `json:"type"`
		Origin string `json:"origin"`
	}
	for i := 0; i < 4; i++ {
		_, raw, readErr := subConn.Read(ctx)
		if readErr != nil {
			t.Fatalf("waiting for favicon_updated ws event: %v", readErr)
		}
		var probe struct {
			Type string `json:"type"`
		}
		_ = json.Unmarshal(raw, &probe)
		if probe.Type == "favicon_updated" {
			_ = json.Unmarshal(raw, &favMsg)
			break
		}
	}
	if favMsg.Type != "favicon_updated" || favMsg.Origin != "https://nas.svc.example.com:8443" {
		t.Fatalf("unexpected favicon_updated ws frame: %+v", favMsg)
	}
}
