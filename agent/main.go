package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/coder/websocket"
	"github.com/shirou/gopsutil/v4/cpu"
	"github.com/shirou/gopsutil/v4/disk"
	"github.com/shirou/gopsutil/v4/host"
	"github.com/shirou/gopsutil/v4/load"
	"github.com/shirou/gopsutil/v4/mem"
	gnet "github.com/shirou/gopsutil/v4/net"
)

// version can be overridden at build time via -ldflags="-X main.version=x.y.z".
var version = "1.0.0"

// MetricReport mirrors FocusGuide server's /api/v1/agent/ws & /api/v1/agent/report payload.
// Strictly read-only telemetry: this agent intentionally contains NO remote command execution capability.
type MetricReport struct {
	CPUUsage    float64 `json:"cpu_usage"`
	CPUCores    int     `json:"cpu_cores,omitempty"`
	MemUsed     uint64  `json:"mem_used"`
	MemTotal    uint64  `json:"mem_total"`
	DiskUsed    uint64  `json:"disk_used"`
	DiskTotal   uint64  `json:"disk_total"`
	NetInSpeed  uint64  `json:"net_in_speed"`
	NetOutSpeed uint64  `json:"net_out_speed"`
	NetTotalIn  uint64  `json:"net_total_in,omitempty"`
	NetTotalOut uint64  `json:"net_total_out,omitempty"`
	Load1       float64 `json:"load_1"`
	Uptime      uint64  `json:"uptime"`
	LatencyMs   float64 `json:"latency_ms"`
	OS          string  `json:"os,omitempty"`
	Arch        string  `json:"arch,omitempty"`
	Timestamp   int64   `json:"timestamp"`
}

type agentConfig struct {
	ServerURL   string
	Token       string
	Interval    time.Duration
	Mode        string // "ws" | "http"
	PingTarget  string // host:port for TCP RTT probe (defaults to server host:port)
	DiskPath    string
	ClientCert  string // PEM client certificate path for mTLS
	ClientKey   string // PEM client private key path for mTLS
	CACert      string // Optional custom CA bundle PEM path
	InsecureTLS bool
}

type collector struct {
	diskPath string
	osName   string
	arch     string
	cores    int

	mu            sync.RWMutex
	lastNetTime   time.Time
	lastBytesRecv uint64
	lastBytesSent uint64
	latencyMs     float64
}

func newCollector(diskPath string) *collector {
	cores, _ := cpu.Counts(true)
	if cores <= 0 {
		cores = runtime.NumCPU()
	}

	osName := runtime.GOOS
	if info, err := host.Info(); err == nil {
		if info.Platform != "" {
			if info.PlatformVersion != "" {
				osName = fmt.Sprintf("%s %s", capitalize(info.Platform), info.PlatformVersion)
			} else {
				osName = capitalize(info.Platform)
			}
		}
	}

	c := &collector{
		diskPath: diskPath,
		osName:   osName,
		arch:     runtime.GOARCH,
		cores:    cores,
	}

	// Prime CPU percent & network counters so the first reported sample has valid rates.
	_, _ = cpu.Percent(0, false)
	recv, sent := readTotalNetBytes()
	c.lastNetTime = time.Now()
	c.lastBytesRecv = recv
	c.lastBytesSent = sent

	return c
}

func (c *collector) startLatencyProber(ctx context.Context, target string) {
	if target == "" {
		return
	}
	probe := func() {
		ms, ok := measureTCPLatency(ctx, target, 3*time.Second)
		if ok {
			c.mu.Lock()
			c.latencyMs = ms
			c.mu.Unlock()
		}
	}

	probe()
	go func() {
		ticker := time.NewTicker(10 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				probe()
			}
		}
	}()
}

func (c *collector) sample() MetricReport {
	now := time.Now()

	cpuPct := 0.0
	if percents, err := cpu.Percent(0, false); err == nil && len(percents) > 0 {
		cpuPct = round1(clamp(percents[0], 0, 100))
	}

	var memUsed, memTotal uint64
	if vm, err := mem.VirtualMemory(); err == nil && vm != nil {
		memUsed = vm.Used
		memTotal = vm.Total
	}

	var diskUsed, diskTotal uint64
	if du, err := disk.Usage(c.diskPath); err == nil && du != nil {
		diskUsed = du.Used
		diskTotal = du.Total
	}

	recv, sent := readTotalNetBytes()
	c.mu.Lock()
	dt := now.Sub(c.lastNetTime).Seconds()
	var inSpeed, outSpeed uint64
	if dt > 0.1 {
		if recv >= c.lastBytesRecv {
			inSpeed = uint64(float64(recv-c.lastBytesRecv) / dt)
		}
		if sent >= c.lastBytesSent {
			outSpeed = uint64(float64(sent-c.lastBytesSent) / dt)
		}
	}
	c.lastNetTime = now
	c.lastBytesRecv = recv
	c.lastBytesSent = sent
	latency := c.latencyMs
	c.mu.Unlock()

	load1 := 0.0
	if avg, err := load.Avg(); err == nil && avg != nil {
		load1 = round2(avg.Load1)
	}

	uptime, _ := host.Uptime()

	return MetricReport{
		CPUUsage:    cpuPct,
		CPUCores:    c.cores,
		MemUsed:     memUsed,
		MemTotal:    memTotal,
		DiskUsed:    diskUsed,
		DiskTotal:   diskTotal,
		NetInSpeed:  inSpeed,
		NetOutSpeed: outSpeed,
		NetTotalIn:  recv,
		NetTotalOut: sent,
		Load1:       load1,
		Uptime:      uptime,
		LatencyMs:   round1(latency),
		OS:          c.osName,
		Arch:        c.arch,
		Timestamp:   now.Unix(),
	}
}

func readTotalNetBytes() (recv uint64, sent uint64) {
	counters, err := gnet.IOCounters(true)
	if err != nil {
		return 0, 0
	}
	for _, nic := range counters {
		name := strings.ToLower(strings.TrimSpace(nic.Name))
		if name == "" ||
			name == "lo" ||
			name == "lo0" ||
			strings.Contains(name, "loopback") ||
			strings.HasPrefix(name, "docker") ||
			strings.HasPrefix(name, "veth") ||
			strings.HasPrefix(name, "br-") {
			continue
		}
		recv += nic.BytesRecv
		sent += nic.BytesSent
	}
	return recv, sent
}

func measureTCPLatency(ctx context.Context, addr string, timeout time.Duration) (float64, bool) {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return 0, false
	}

	probeCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	// Resolve DNS BEFORE starting the stopwatch so resolver latency (e.g. Tailscale MagicDNS
	// or upstream nameservers under CGO_ENABLED=0) is excluded from true TCP RTT.
	var targetIPs []string
	if net.ParseIP(host) != nil {
		targetIPs = []string{host}
	} else {
		ips, err := net.DefaultResolver.LookupHost(probeCtx, host)
		if err != nil || len(ips) == 0 {
			return 0, false
		}
		targetIPs = ips
	}

	perDialTimeout := timeout
	if len(targetIPs) > 1 && perDialTimeout > 1500*time.Millisecond {
		perDialTimeout = 1500 * time.Millisecond
	}

	for _, ip := range targetIPs {
		dialAddr := net.JoinHostPort(ip, port)
		dialer := &net.Dialer{Timeout: perDialTimeout}

		start := time.Now()
		conn, err := dialer.DialContext(probeCtx, "tcp", dialAddr)
		if err != nil {
			continue
		}
		elapsedMs := float64(time.Since(start).Microseconds()) / 1000.0
		_ = conn.Close()
		return elapsedMs, true
	}
	return 0, false
}

func main() {
	cfg := parseFlags()

	if cfg.ServerURL == "" || cfg.Token == "" {
		log.Fatalf("both --server (or FOCUSGUIDE_SERVER) and --token (or FOCUSGUIDE_TOKEN) are required")
	}

	parsedServer, err := url.Parse(strings.TrimRight(cfg.ServerURL, "/"))
	if err != nil || (parsedServer.Scheme != "http" && parsedServer.Scheme != "https") || parsedServer.Host == "" {
		log.Fatalf("invalid --server URL %q (expected http:// or https://)", cfg.ServerURL)
	}

	pingTarget := resolvePingTarget(cfg.PingTarget, parsedServer)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	col := newCollector(cfg.DiskPath)
	col.startLatencyProber(ctx, pingTarget)

	tlsMgr, err := newTLSManager(cfg)
	if err != nil {
		log.Fatalf("invalid TLS/mTLS configuration: %v", err)
	}
	tlsMgr.StartWatcher(ctx)

	log.Printf("FocusGuide Agent v%s started (os=%s/%s, cores=%d, mode=%s, interval=%s, disk=%s, ping=%s, mtls=%t, custom_ca=%t)",
		version, col.osName, col.arch, col.cores, cfg.Mode, cfg.Interval, cfg.DiskPath, pingTarget, cfg.ClientCert != "", cfg.CACert != "")

	if cfg.Mode == "http" {
		runHTTPLoop(ctx, parsedServer, cfg, col, tlsMgr)
	} else {
		runWSLoop(ctx, parsedServer, cfg, col, tlsMgr)
	}

	log.Println("FocusGuide Agent stopped cleanly")
}

var errCertReloaded = errors.New("tls certificates reloaded")

func runWSLoop(ctx context.Context, serverURL *url.URL, cfg agentConfig, col *collector, tlsMgr *tlsManager) {
	wsScheme := "ws"
	if serverURL.Scheme == "https" {
		wsScheme = "wss"
	}
	wsEndpoint := fmt.Sprintf("%s://%s%s/api/v1/agent/ws?token=%s",
		wsScheme, serverURL.Host, strings.TrimRight(serverURL.Path, "/"), url.QueryEscape(cfg.Token))

	backoff := time.Second
	const maxBackoff = 30 * time.Second

	for {
		if ctx.Err() != nil {
			return
		}

		// Ensure latest certificates/CA are picked up before every dial attempt.
		if reloaded, err := tlsMgr.ReloadIfChanged(false); err != nil {
			log.Printf("certificate reload warning (keeping previous valid config): %v", err)
		} else if reloaded {
			log.Printf("reloaded updated TLS/mTLS certificates from disk")
		}

		dialCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		conn, _, err := websocket.Dial(dialCtx, wsEndpoint, &websocket.DialOptions{
			HTTPClient: tlsMgr.HTTPClient(),
			HTTPHeader: http.Header{
				"Authorization": []string{"Bearer " + cfg.Token},
				"User-Agent":    []string{"FocusGuide-Agent/" + version},
			},
		})
		cancel()

		if err != nil {
			log.Printf("ws dial failed (%v); retrying in %s", err, backoff)
			if !sleepCtx(ctx, backoff) {
				return
			}
			backoff = minDuration(backoff*2, maxBackoff)
			continue
		}

		log.Printf("connected to %s://%s/api/v1/agent/ws", wsScheme, serverURL.Host)
		backoff = time.Second

		if err := streamWSSamples(ctx, conn, cfg.Interval, col, tlsMgr.ReloadSignal()); err != nil && ctx.Err() == nil {
			if errors.Is(err, errCertReloaded) {
				log.Printf("reconnecting websocket immediately to apply rotated TLS/mTLS certificates")
				continue
			}
			log.Printf("ws stream disconnected (%v); reconnecting in %s", err, backoff)
			if !sleepCtx(ctx, backoff) {
				return
			}
			backoff = minDuration(backoff*2, maxBackoff)
		}
	}
}

func streamWSSamples(ctx context.Context, conn *websocket.Conn, interval time.Duration, col *collector, reloadCh <-chan struct{}) error {
	defer func() { _ = conn.CloseNow() }()

	// Background read loop handles ping/pong and detects remote close immediately.
	readErrCh := make(chan error, 1)
	go func() {
		for {
			if _, _, err := conn.Read(ctx); err != nil {
				readErrCh <- err
				return
			}
		}
	}()

	sendOne := func() error {
		payload, err := json.Marshal(col.sample())
		if err != nil {
			return err
		}
		writeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		return conn.Write(writeCtx, websocket.MessageText, payload)
	}

	if err := sendOne(); err != nil {
		return err
	}

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			_ = conn.Close(websocket.StatusNormalClosure, "shutdown")
			return nil
		case <-reloadCh:
			_ = conn.Close(websocket.StatusGoingAway, "tls cert reload")
			return errCertReloaded
		case err := <-readErrCh:
			return err
		case <-ticker.C:
			if err := sendOne(); err != nil {
				return err
			}
		}
	}
}

func runHTTPLoop(ctx context.Context, serverURL *url.URL, cfg agentConfig, col *collector, tlsMgr *tlsManager) {
	endpoint := strings.TrimRight(serverURL.String(), "/") + "/api/v1/agent/report"
	ticker := time.NewTicker(cfg.Interval)
	defer ticker.Stop()

	post := func() {
		body, err := json.Marshal(col.sample())
		if err != nil {
			return
		}
		reqCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
		defer cancel()

		req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, endpoint, bytes.NewReader(body))
		if err != nil {
			return
		}
		req.Header.Set("Authorization", "Bearer "+cfg.Token)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", "FocusGuide-Agent/"+version)

		resp, err := tlsMgr.HTTPClient().Do(req)
		if err != nil {
			log.Printf("http report failed: %v", err)
			return
		}
		_, _ = io.Copy(io.Discard, resp.Body)
		_ = resp.Body.Close()
		if resp.StatusCode >= 400 {
			log.Printf("http report rejected with status %d", resp.StatusCode)
		}
	}

	post()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			post()
		}
	}
}

func parseFlags() agentConfig {
	defaultDisk := "/"
	if runtime.GOOS == "windows" {
		defaultDisk = `C:\`
	}

	defaultInterval := 2 * time.Second
	if envInt := strings.TrimSpace(os.Getenv("FOCUSGUIDE_INTERVAL")); envInt != "" {
		if d, err := time.ParseDuration(envInt); err == nil && d >= 500*time.Millisecond {
			defaultInterval = d
		}
	}

	defaultMode := strings.ToLower(strings.TrimSpace(os.Getenv("FOCUSGUIDE_MODE")))
	if defaultMode != "http" {
		defaultMode = "ws"
	}

	defaultInsecure := strings.EqualFold(strings.TrimSpace(os.Getenv("FOCUSGUIDE_INSECURE")), "true")

	serverFlag := flag.String("server", strings.TrimSpace(os.Getenv("FOCUSGUIDE_SERVER")), "FocusGuide server URL (e.g. https://guide.example.com)")
	tokenFlag := flag.String("token", strings.TrimSpace(os.Getenv("FOCUSGUIDE_TOKEN")), "Node reporting token from FocusGuide")
	intervalFlag := flag.Duration("interval", defaultInterval, "Telemetry report interval (min 500ms)")
	modeFlag := flag.String("mode", defaultMode, "Transport mode: ws (default) or http")
	pingFlag := flag.String("ping-target", strings.TrimSpace(os.Getenv("FOCUSGUIDE_PING_TARGET")), "Optional TCP ping target host:port (defaults to server host)")
	diskFlag := flag.String("disk-path", firstNonEmpty(os.Getenv("FOCUSGUIDE_DISK_PATH"), defaultDisk), "Root partition path to monitor")
	clientCertFlag := flag.String("client-cert", strings.TrimSpace(os.Getenv("FOCUSGUIDE_CLIENT_CERT")), "Path to PEM client certificate for mTLS")
	clientKeyFlag := flag.String("client-key", strings.TrimSpace(os.Getenv("FOCUSGUIDE_CLIENT_KEY")), "Path to PEM client private key for mTLS")
	caCertFlag := flag.String("ca-cert", strings.TrimSpace(os.Getenv("FOCUSGUIDE_CA_CERT")), "Optional path to custom CA certificate PEM")
	insecureFlag := flag.Bool("insecure", defaultInsecure, "Skip TLS certificate verification")
	showVersion := flag.Bool("version", false, "Print version and exit")
	flag.Parse()

	if *showVersion {
		fmt.Printf("focusguide-agent %s (%s/%s)\n", version, runtime.GOOS, runtime.GOARCH)
		os.Exit(0)
	}

	interval := *intervalFlag
	if interval < 500*time.Millisecond {
		interval = 500 * time.Millisecond
	}

	mode := strings.ToLower(strings.TrimSpace(*modeFlag))
	if mode != "http" {
		mode = "ws"
	}

	return agentConfig{
		ServerURL:   strings.TrimSpace(*serverFlag),
		Token:       strings.TrimSpace(*tokenFlag),
		Interval:    interval,
		Mode:        mode,
		PingTarget:  strings.TrimSpace(*pingFlag),
		DiskPath:    strings.TrimSpace(*diskFlag),
		ClientCert:  strings.TrimSpace(*clientCertFlag),
		ClientKey:   strings.TrimSpace(*clientKeyFlag),
		CACert:      strings.TrimSpace(*caCertFlag),
		InsecureTLS: *insecureFlag,
	}
}

func buildTLSConfig(cfg agentConfig) (*tls.Config, error) {
	tlsCfg := &tls.Config{
		MinVersion:         tls.VersionTLS12,
		InsecureSkipVerify: cfg.InsecureTLS,
	}

	hasCert := cfg.ClientCert != ""
	hasKey := cfg.ClientKey != ""
	if hasCert != hasKey {
		return nil, fmt.Errorf("both --client-cert and --client-key must be specified together for mTLS")
	}
	if hasCert && hasKey {
		initialCert, err := tls.LoadX509KeyPair(cfg.ClientCert, cfg.ClientKey)
		if err != nil {
			return nil, fmt.Errorf("load mTLS client keypair (%s, %s): %w", cfg.ClientCert, cfg.ClientKey, err)
		}
		var certMu sync.Mutex
		cachedCert := initialCert
		// Reload certificate pair on each TLS handshake so renewed client certs work seamlessly on reconnect.
		tlsCfg.GetClientCertificate = func(*tls.CertificateRequestInfo) (*tls.Certificate, error) {
			certMu.Lock()
			defer certMu.Unlock()
			if reloaded, err := tls.LoadX509KeyPair(cfg.ClientCert, cfg.ClientKey); err == nil {
				cachedCert = reloaded
			}
			out := cachedCert
			return &out, nil
		}
	}

	if cfg.CACert != "" {
		caPEM, err := os.ReadFile(cfg.CACert)
		if err != nil {
			return nil, fmt.Errorf("read --ca-cert %s: %w", cfg.CACert, err)
		}
		pool, err := x509.SystemCertPool()
		if err != nil || pool == nil {
			pool = x509.NewCertPool()
		}
		if !pool.AppendCertsFromPEM(caPEM) {
			return nil, fmt.Errorf("parse --ca-cert %s: no valid PEM certificates found", cfg.CACert)
		}
		tlsCfg.RootCAs = pool
	}

	return tlsCfg, nil
}

// tlsManager owns the live HTTP client / TLS config and supports hot-reloading both
// mTLS client keypairs and custom CA bundles (including multi-CA rotation bundles)
// on file changes (polled every 30s) or on SIGHUP (`systemctl reload focusguide-agent`).
type tlsManager struct {
	cfg         agentConfig
	mu          sync.RWMutex
	fingerprint string
	tlsConfig   *tls.Config
	httpClient  *http.Client
	reloadCh    chan struct{}
}

func newTLSManager(cfg agentConfig) (*tlsManager, error) {
	tlsCfg, err := buildTLSConfig(cfg)
	if err != nil {
		return nil, err
	}
	fp, _ := computeCertFingerprint(cfg)
	return &tlsManager{
		cfg:         cfg,
		fingerprint: fp,
		tlsConfig:   tlsCfg,
		httpClient:  newAgentHTTPClient(tlsCfg),
		reloadCh:    make(chan struct{}, 1),
	}, nil
}

func newAgentHTTPClient(tlsCfg *tls.Config) *http.Client {
	return &http.Client{
		Timeout: 10 * time.Second,
		Transport: &http.Transport{
			TLSClientConfig: tlsCfg,
		},
	}
}

func (m *tlsManager) HTTPClient() *http.Client {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.httpClient
}

func (m *tlsManager) TLSConfig() *tls.Config {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.tlsConfig.Clone()
}

func (m *tlsManager) ReloadSignal() <-chan struct{} {
	return m.reloadCh
}

func (m *tlsManager) hasCertFiles() bool {
	return m.cfg.ClientCert != "" || m.cfg.CACert != ""
}

// ReloadIfChanged re-reads client cert/key and CA bundle from disk when files changed (or force=true).
// If new files are mid-copy or invalid, it keeps the last valid TLS config active and returns an error.
func (m *tlsManager) ReloadIfChanged(force bool) (bool, error) {
	if !m.hasCertFiles() {
		return false, nil
	}
	fp, err := computeCertFingerprint(m.cfg)
	if err != nil {
		return false, err
	}

	m.mu.RLock()
	same := fp == m.fingerprint
	m.mu.RUnlock()
	if !force && same {
		return false, nil
	}

	nextTLS, err := buildTLSConfig(m.cfg)
	if err != nil {
		return false, err
	}
	nextClient := newAgentHTTPClient(nextTLS)

	m.mu.Lock()
	oldClient := m.httpClient
	m.tlsConfig = nextTLS
	m.httpClient = nextClient
	m.fingerprint = fp
	m.mu.Unlock()

	if oldClient != nil {
		oldClient.CloseIdleConnections()
	}
	select {
	case m.reloadCh <- struct{}{}:
	default:
	}
	return true, nil
}

func (m *tlsManager) StartWatcher(ctx context.Context) {
	if !m.hasCertFiles() {
		return
	}
	sighupCh, stopSig := notifyReloadSignal()
	go func() {
		defer stopSig()
		ticker := time.NewTicker(30 * time.Second)
		defer ticker.Stop()

		for {
			select {
			case <-ctx.Done():
				return
			case <-sighupCh:
				reloaded, err := m.ReloadIfChanged(true)
				if err != nil {
					log.Printf("SIGHUP certificate reload failed (keeping active certs): %v", err)
				} else if reloaded {
					log.Printf("reloaded TLS/mTLS certificates via SIGHUP")
				}
			case <-ticker.C:
				reloaded, err := m.ReloadIfChanged(false)
				if err != nil {
					log.Printf("certificate hot-reload skipped (keeping active certs): %v", err)
				} else if reloaded {
					log.Printf("detected updated TLS/mTLS certificate files on disk; hot-reloaded")
				}
			}
		}
	}()
}

func computeCertFingerprint(cfg agentConfig) (string, error) {
	h := sha256.New()
	for _, p := range []string{cfg.ClientCert, cfg.ClientKey, cfg.CACert} {
		if p == "" {
			continue
		}
		data, err := os.ReadFile(p)
		if err != nil {
			return "", err
		}
		_, _ = h.Write([]byte(p))
		_, _ = h.Write([]byte{0})
		_, _ = h.Write(data)
		_, _ = h.Write([]byte{0})
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func resolvePingTarget(explicit string, serverURL *url.URL) string {
	if explicit != "" {
		if _, _, err := net.SplitHostPort(explicit); err == nil {
			return explicit
		}
		return net.JoinHostPort(explicit, "443")
	}
	host := serverURL.Hostname()
	port := serverURL.Port()
	if port == "" {
		if serverURL.Scheme == "https" {
			port = "443"
		} else {
			port = "80"
		}
	}
	if host == "" {
		return ""
	}
	return net.JoinHostPort(host, port)
}

func sleepCtx(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

func minDuration(a, b time.Duration) time.Duration {
	if a < b {
		return a
	}
	return b
}

func firstNonEmpty(a, b string) string {
	if strings.TrimSpace(a) != "" {
		return strings.TrimSpace(a)
	}
	return b
}

func capitalize(s string) string {
	if s == "" {
		return ""
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

func clamp(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func round1(v float64) float64 {
	return math.Round(v*10) / 10
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}
