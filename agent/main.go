package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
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
	dialer := &net.Dialer{Timeout: timeout}
	probeCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	start := time.Now()
	conn, err := dialer.DialContext(probeCtx, "tcp", addr)
	if err != nil {
		return 0, false
	}
	_ = conn.Close()
	return float64(time.Since(start).Microseconds()) / 1000.0, true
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

	httpClient := &http.Client{
		Timeout: 10 * time.Second,
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: cfg.InsecureTLS},
		},
	}

	log.Printf("FocusGuide Agent v%s started (os=%s/%s, cores=%d, mode=%s, interval=%s, disk=%s, ping=%s)",
		version, col.osName, col.arch, col.cores, cfg.Mode, cfg.Interval, cfg.DiskPath, pingTarget)

	if cfg.Mode == "http" {
		runHTTPLoop(ctx, parsedServer, cfg, col, httpClient)
	} else {
		runWSLoop(ctx, parsedServer, cfg, col, httpClient)
	}

	log.Println("FocusGuide Agent stopped cleanly")
}

func runWSLoop(ctx context.Context, serverURL *url.URL, cfg agentConfig, col *collector, httpClient *http.Client) {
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

		dialCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		conn, _, err := websocket.Dial(dialCtx, wsEndpoint, &websocket.DialOptions{
			HTTPClient: httpClient,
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

		if err := streamWSSamples(ctx, conn, cfg.Interval, col); err != nil && ctx.Err() == nil {
			log.Printf("ws stream disconnected (%v); reconnecting in %s", err, backoff)
			if !sleepCtx(ctx, backoff) {
				return
			}
			backoff = minDuration(backoff*2, maxBackoff)
		}
	}
}

func streamWSSamples(ctx context.Context, conn *websocket.Conn, interval time.Duration, col *collector) error {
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
		case err := <-readErrCh:
			return err
		case <-ticker.C:
			if err := sendOne(); err != nil {
				return err
			}
		}
	}
}

func runHTTPLoop(ctx context.Context, serverURL *url.URL, cfg agentConfig, col *collector, httpClient *http.Client) {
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

		resp, err := httpClient.Do(req)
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
		InsecureTLS: *insecureFlag,
	}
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
