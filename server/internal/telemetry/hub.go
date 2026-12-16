package telemetry

import (
	"context"
	"encoding/json"
	"log"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"focusguide/server/internal/model"
)

const (
	DefaultRingCapacity      = 60
	DefaultOfflineTimeout    = 15 * time.Second
	DefaultBroadcastInterval = 2 * time.Second
	DefaultFlushInterval     = 60 * time.Second
	DefaultRetentionDays     = 365
)

type nodeState struct {
	meta     model.Node
	isMock   bool
	lastSeen time.Time
	ring     *RingBuffer[model.MetricReport]

	// Detected runtime info from agent reports
	detectedOS   string
	detectedArch string

	// Live per-minute persistence accumulator + reboot-safe traffic baseline
	curMin         minuteAccumulator
	hasPrevTotal   bool
	prevTotalIn    uint64
	prevTotalOut   uint64
	prevReportTime time.Time

	// Cached card summaries hydrated from SQLite and updated on every minute flush
	persistedTotalIn  uint64
	persistedTotalOut uint64
	uptime24hPct      float64
	uptime24h         []model.UptimeBucket
}

// Subscriber receives marshaled TelemetryBroadcast frames.
type Subscriber struct {
	C chan []byte
}

// Hub maintains real-time node telemetry in memory, persists 1-year downsampled history to SQLite,
// and broadcasts snapshots to WebSocket subscribers.
type Hub struct {
	mu                sync.RWMutex
	nodes             map[string]*nodeState
	subscribers       map[*Subscriber]struct{}
	offlineTimeout    time.Duration
	broadcastInterval time.Duration
	flushInterval     time.Duration
	retentionDays     int
	ringCapacity      int
	groupOrder        []string
	persistence       MetricsPersistence
}

// NewHub creates a telemetry Hub with standard 60-sample ring buffers, 15s offline detection, and 2s broadcast cadence.
func NewHub() *Hub {
	return &Hub{
		nodes:             make(map[string]*nodeState),
		subscribers:       make(map[*Subscriber]struct{}),
		offlineTimeout:    DefaultOfflineTimeout,
		broadcastInterval: DefaultBroadcastInterval,
		flushInterval:     DefaultFlushInterval,
		retentionDays:     DefaultRetentionDays,
		ringCapacity:      DefaultRingCapacity,
	}
}

// WithPersistence attaches a SQLite store for 1-year metric archiving, cumulative traffic, and uptime bars.
func (h *Hub) WithPersistence(p MetricsPersistence, retentionDays int) *Hub {
	h.mu.Lock()
	h.persistence = p
	if retentionDays > 0 {
		h.retentionDays = retentionDays
	}
	h.mu.Unlock()
	if p != nil {
		h.RefreshPersistedSummaries(context.Background())
	}
	return h
}

// SetOfflineTimeout overrides the heartbeat expiry threshold (useful for unit tests).
func (h *Hub) SetOfflineTimeout(d time.Duration) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if d > 0 {
		h.offlineTimeout = d
	}
}

// SetBroadcastInterval overrides the push cadence (useful for unit tests).
func (h *Hub) SetBroadcastInterval(d time.Duration) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if d > 0 {
		h.broadcastInterval = d
	}
}

// SetGroupOrder stores the custom display ordering of server groups.
func (h *Hub) SetGroupOrder(order []string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	cp := make([]string, 0, len(order))
	for _, g := range order {
		t := strings.TrimSpace(g)
		if t != "" {
			cp = append(cp, t)
		}
	}
	h.groupOrder = cp
}

// SyncNode inserts or updates node metadata without resetting its existing metric buffer.
func (h *Hub) SyncNode(n model.Node, isMock bool) {
	h.mu.Lock()
	sanitized := n
	sanitized.Token = "" // Never retain raw agent token in public telemetry state.

	if existing, ok := h.nodes[n.ID]; ok {
		existing.meta = sanitized
		existing.isMock = isMock
		h.mu.Unlock()
		return
	}
	st := &nodeState{
		meta:         sanitized,
		isMock:       isMock,
		ring:         NewRingBuffer[model.MetricReport](h.ringCapacity),
		uptime24hPct: -1,
	}
	h.nodes[n.ID] = st
	p := h.persistence
	h.mu.Unlock()

	if p != nil && !isMock {
		h.refreshNodeSummary(context.Background(), p, n.ID)
	}
}

// RemoveNode unregisters a node from live telemetry.
func (h *Hub) RemoveNode(id string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.nodes, id)
}

// RecordReport ingests a telemetry frame from an agent or mock generator.
func (h *Hub) RecordReport(nodeID string, report model.MetricReport) {
	now := time.Now()
	if report.Timestamp <= 0 {
		report.Timestamp = now.Unix()
	}
	if report.CPUUsage < 0 {
		report.CPUUsage = 0
	} else if report.CPUUsage > 100 {
		report.CPUUsage = 100
	}
	report.CPUUsage = round1(report.CPUUsage)
	report.Load1 = round2(report.Load1)
	report.LatencyMs = round1(report.LatencyMs)

	h.mu.Lock()
	state, ok := h.nodes[nodeID]
	if ok {
		// Compute reboot-safe network byte deltas (preferring true cumulative counters when agent sends them).
		var deltaIn, deltaOut uint64
		if report.NetTotalIn > 0 || report.NetTotalOut > 0 {
			if state.hasPrevTotal {
				if report.NetTotalIn >= state.prevTotalIn {
					deltaIn = report.NetTotalIn - state.prevTotalIn
				} else {
					deltaIn = report.NetTotalIn // counter reset after reboot
				}
				if report.NetTotalOut >= state.prevTotalOut {
					deltaOut = report.NetTotalOut - state.prevTotalOut
				} else {
					deltaOut = report.NetTotalOut
				}
			}
			state.prevTotalIn = report.NetTotalIn
			state.prevTotalOut = report.NetTotalOut
			state.hasPrevTotal = true
		} else if !state.prevReportTime.IsZero() {
			dt := now.Sub(state.prevReportTime).Seconds()
			if dt > 0 && dt <= 30 {
				deltaIn = uint64(float64(report.NetInSpeed) * dt)
				deltaOut = uint64(float64(report.NetOutSpeed) * dt)
			}
		}

		state.prevReportTime = now
		state.lastSeen = now
		if strings.TrimSpace(report.OS) != "" {
			state.detectedOS = strings.TrimSpace(report.OS)
		}
		if strings.TrimSpace(report.Arch) != "" {
			state.detectedArch = strings.TrimSpace(report.Arch)
		}
		state.ring.Push(report)
		state.curMin.add(report, deltaIn, deltaOut)
	}
	h.mu.Unlock()
}

// RecordHistoricalReport pushes a pre-timestamped sample (used to pre-warm mock charts).
func (h *Hub) RecordHistoricalReport(nodeID string, report model.MetricReport, seenAt time.Time) {
	h.mu.Lock()
	state, ok := h.nodes[nodeID]
	if ok {
		if seenAt.After(state.lastSeen) {
			state.lastSeen = seenAt
		}
		state.ring.Push(report)
	}
	h.mu.Unlock()
}

// IsNodeOnline reports whether a specific node has reported within the offline timeout window.
func (h *Hub) IsNodeOnline(nodeID string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	st, ok := h.nodes[nodeID]
	if !ok || st.lastSeen.IsZero() {
		return false
	}
	return time.Since(st.lastSeen) <= h.offlineTimeout
}

// FlushMetrics persists the current minute's aggregated samples & online ticks into SQLite
// (both node_metrics_min and node_metrics_hour) and refreshes cached 24h status bars and traffic totals.
func (h *Hub) FlushMetrics(ctx context.Context) error {
	h.mu.Lock()
	p := h.persistence
	if p == nil {
		h.mu.Unlock()
		return nil
	}

	now := time.Now()
	bucketTS := (now.Unix() / 60) * 60
	offlineTimeout := h.offlineTimeout

	batch := make([]model.MetricBucket, 0, len(h.nodes))
	nodeIDs := make([]string, 0, len(h.nodes))
	for id, st := range h.nodes {
		if st.isMock {
			continue
		}
		wasOnline := !st.lastSeen.IsZero() && now.Sub(st.lastSeen) <= offlineTimeout
		bucket := st.curMin.toBucket(id, bucketTS, wasOnline)
		st.curMin = minuteAccumulator{} // reset for next minute
		batch = append(batch, bucket)
		nodeIDs = append(nodeIDs, id)
	}
	h.mu.Unlock()

	if len(batch) == 0 {
		return nil
	}
	if err := p.UpsertMinuteAndHourMetrics(ctx, batch); err != nil {
		return err
	}

	for _, id := range nodeIDs {
		h.refreshNodeSummary(ctx, p, id)
	}
	return nil
}

// RefreshPersistedSummaries hydrates cached traffic totals and 24h uptime bars for all registered nodes.
func (h *Hub) RefreshPersistedSummaries(ctx context.Context) {
	h.mu.RLock()
	p := h.persistence
	ids := make([]string, 0, len(h.nodes))
	for id, st := range h.nodes {
		if !st.isMock {
			ids = append(ids, id)
		}
	}
	h.mu.RUnlock()

	if p == nil {
		return
	}
	totals, err := p.GetAllTrafficTotals(ctx)
	if err == nil {
		h.mu.Lock()
		for id, pair := range totals {
			if st, ok := h.nodes[id]; ok {
				st.persistedTotalIn = pair[0]
				st.persistedTotalOut = pair[1]
			}
		}
		h.mu.Unlock()
	}

	for _, id := range ids {
		h.refreshNodeSummary(ctx, p, id)
	}
}

func (h *Hub) refreshNodeSummary(ctx context.Context, p MetricsPersistence, nodeID string) {
	now := time.Now()
	since24h := now.Add(-25 * time.Hour).Unix()
	hours, err := p.QueryHourMetrics(ctx, nodeID, since24h)
	if err != nil {
		return
	}
	traffic, trafficErr := p.GetTrafficSummary(ctx, nodeID, now)

	h.mu.Lock()
	defer h.mu.Unlock()
	st, ok := h.nodes[nodeID]
	if !ok {
		return
	}
	online := !st.lastSeen.IsZero() && now.Sub(st.lastSeen) <= h.offlineTimeout
	bars, pct := buildUptimeBuckets(hours, now, "24h", online)
	st.uptime24h = bars
	st.uptime24hPct = pct
	if trafficErr == nil {
		st.persistedTotalIn = traffic.TotalIn
		st.persistedTotalOut = traffic.TotalOut
	}
}

// GetNodeMetrics returns historical series, multi-period traffic, and uptime status bars for a node detail view.
func (h *Hub) GetNodeMetrics(ctx context.Context, nodeID, rangeName, uptimeRange string) (model.NodeMetricsResponse, bool, error) {
	switch rangeName {
	case "realtime", "1h", "24h", "7d", "30d", "1y":
	default:
		rangeName = "24h"
	}
	switch uptimeRange {
	case "24h", "7d", "30d", "1y":
	default:
		uptimeRange = "24h"
	}

	now := time.Now()

	h.mu.RLock()
	st, exists := h.nodes[nodeID]
	if !exists {
		h.mu.RUnlock()
		return model.NodeMetricsResponse{}, false, nil
	}
	if st.isMock {
		resp := buildMockMetricsResponse(st, rangeName, uptimeRange, now)
		h.mu.RUnlock()
		return resp, true, nil
	}
	p := h.persistence
	online := !st.lastSeen.IsZero() && now.Sub(st.lastSeen) <= h.offlineTimeout
	ringSnap := st.ring.Snapshot()
	curAcc := st.curMin
	h.mu.RUnlock()

	if p == nil {
		bars, pct := buildUptimeBuckets(nil, now, uptimeRange, online)
		return model.NodeMetricsResponse{
			NodeID:        nodeID,
			Range:         rangeName,
			UptimeRange:   uptimeRange,
			UptimePct:     pct,
			Traffic: model.TrafficSummary{
				TodayIn:  curAcc.trafficInDelta,
				TodayOut: curAcc.trafficOutDelta,
				MonthIn:  curAcc.trafficInDelta,
				MonthOut: curAcc.trafficOutDelta,
				TotalIn:  curAcc.trafficInDelta,
				TotalOut: curAcc.trafficOutDelta,
			},
			UptimeBuckets: bars,
			Series:        ringToBuckets(ringSnap),
		}, true, nil
	}

	// 1. Traffic totals (persisted + unflushed current-minute delta)
	traffic, err := p.GetTrafficSummary(ctx, nodeID, now)
	if err != nil {
		return model.NodeMetricsResponse{}, true, err
	}
	traffic.TodayIn += curAcc.trafficInDelta
	traffic.TodayOut += curAcc.trafficOutDelta
	traffic.MonthIn += curAcc.trafficInDelta
	traffic.MonthOut += curAcc.trafficOutDelta
	traffic.TotalIn += curAcc.trafficInDelta
	traffic.TotalOut += curAcc.trafficOutDelta

	// 2. Uptime status bar buckets
	var uptimeSince int64
	switch uptimeRange {
	case "7d":
		uptimeSince = now.AddDate(0, 0, -8).Unix()
	case "30d":
		uptimeSince = now.AddDate(0, 0, -31).Unix()
	case "1y":
		uptimeSince = now.AddDate(0, 0, -366).Unix()
	default:
		uptimeSince = now.Add(-25 * time.Hour).Unix()
	}
	uptimeHours, err := p.QueryHourMetrics(ctx, nodeID, uptimeSince)
	if err != nil {
		return model.NodeMetricsResponse{}, true, err
	}
	uptimeBuckets, uptimePct := buildUptimeBuckets(uptimeHours, now, uptimeRange, online)

	// 3. Chart series for requested range
	var series []model.MetricBucket
	switch rangeName {
	case "realtime":
		series = ringToBuckets(ringSnap)
	case "1h":
		mins, qErr := p.QueryMinuteMetrics(ctx, nodeID, now.Add(-65*time.Minute).Unix())
		if qErr != nil {
			return model.NodeMetricsResponse{}, true, qErr
		}
		series = mins
	case "24h":
		mins, qErr := p.QueryMinuteMetrics(ctx, nodeID, now.Add(-24*time.Hour).Unix())
		if qErr != nil {
			return model.NodeMetricsResponse{}, true, qErr
		}
		if len(mins) > 0 {
			series = downsampleSeries(mins, 144)
		} else {
			hrs, hErr := p.QueryHourMetrics(ctx, nodeID, now.Add(-24*time.Hour).Unix())
			if hErr != nil {
				return model.NodeMetricsResponse{}, true, hErr
			}
			series = hrs
		}
	case "7d":
		hrs, qErr := p.QueryHourMetrics(ctx, nodeID, now.AddDate(0, 0, -7).Unix())
		if qErr != nil {
			return model.NodeMetricsResponse{}, true, qErr
		}
		series = downsampleSeries(hrs, 168)
	case "30d":
		hrs, qErr := p.QueryHourMetrics(ctx, nodeID, now.AddDate(0, 0, -30).Unix())
		if qErr != nil {
			return model.NodeMetricsResponse{}, true, qErr
		}
		series = downsampleSeries(hrs, 180)
	case "1y":
		hrs, qErr := p.QueryHourMetrics(ctx, nodeID, now.AddDate(0, 0, -365).Unix())
		if qErr != nil {
			return model.NodeMetricsResponse{}, true, qErr
		}
		series = downsampleSeries(hrs, 180)
	}

	// Append current live unflushed sample for non-realtime ranges so freshly added nodes have immediate data points.
	if rangeName != "realtime" && curAcc.samples > 0 {
		liveBucket := curAcc.toBucket(nodeID, now.Unix(), online)
		if len(series) == 0 || series[len(series)-1].TS < liveBucket.TS {
			series = append(series, liveBucket)
		}
	}

	return model.NodeMetricsResponse{
		NodeID:        nodeID,
		Range:         rangeName,
		UptimeRange:   uptimeRange,
		UptimePct:     uptimePct,
		Traffic:       traffic,
		UptimeBuckets: uptimeBuckets,
		Series:        series,
	}, true, nil
}

// Snapshot builds the complete fleet telemetry snapshot and compact history per node.
func (h *Hub) Snapshot() model.TelemetryBroadcast {
	now := time.Now()
	h.mu.RLock()
	offlineTimeout := h.offlineTimeout
	groupOrderCopy := make([]string, len(h.groupOrder))
	copy(groupOrderCopy, h.groupOrder)

	states := make([]*nodeState, 0, len(h.nodes))
	for _, st := range h.nodes {
		states = append(states, st)
	}

	nodesOut := make([]model.NodeTelemetry, 0, len(states))
	summary := model.TelemetrySummary{
		TotalNodes: len(states),
	}

	for _, st := range states {
		online := !st.lastSeen.IsZero() && now.Sub(st.lastSeen) <= offlineTimeout
		status := "offline"
		if online {
			status = "online"
			summary.OnlineNodes++
		}

		rawHistory := st.ring.Snapshot()
		history := make([]model.MetricHistoryPoint, 0, len(rawHistory))
		for _, sample := range rawHistory {
			memPct := 0.0
			if sample.MemTotal > 0 {
				memPct = round1(float64(sample.MemUsed) * 100.0 / float64(sample.MemTotal))
			}
			history = append(history, model.MetricHistoryPoint{
				CPUUsage:    sample.CPUUsage,
				MemPercent:  memPct,
				NetInSpeed:  sample.NetInSpeed,
				NetOutSpeed: sample.NetOutSpeed,
				LatencyMs:   sample.LatencyMs,
				Timestamp:   sample.Timestamp,
			})
		}

		var latestPtr *model.MetricReport
		if latest, ok := st.ring.Latest(); ok {
			copyLatest := latest
			if !online {
				copyLatest.NetInSpeed = 0
				copyLatest.NetOutSpeed = 0
			} else {
				summary.TotalNetInSpeed += copyLatest.NetInSpeed
				summary.TotalNetOutSpeed += copyLatest.NetOutSpeed
			}
			latestPtr = &copyLatest
		}

		var lastSeenUnix int64
		if !st.lastSeen.IsZero() {
			lastSeenUnix = st.lastSeen.Unix()
		}

		osLabel := strings.TrimSpace(st.meta.OS)
		if osLabel == "" {
			osLabel = st.detectedOS
		}

		var totalIn, totalOut uint64
		var uptime24h []model.UptimeBucket
		var uptime24hPct float64

		if st.isMock {
			mockSnap := buildMockMetricsResponse(st, "realtime", "24h", now)
			totalIn = mockSnap.Traffic.TotalIn
			totalOut = mockSnap.Traffic.TotalOut
			uptime24h = mockSnap.UptimeBuckets
			uptime24hPct = mockSnap.UptimePct
		} else {
			totalIn = st.persistedTotalIn + st.curMin.trafficInDelta
			totalOut = st.persistedTotalOut + st.curMin.trafficOutDelta
			if len(st.uptime24h) == 24 {
				uptime24h = make([]model.UptimeBucket, len(st.uptime24h))
				copy(uptime24h, st.uptime24h)
				uptime24hPct = st.uptime24hPct
				// Immediately turn the current hour bar green if node just came online before the 60s flush.
				if online && uptime24h[23].ExpectedTicks == 0 {
					uptime24h[23].OnlineTicks = 1
					uptime24h[23].ExpectedTicks = 1
					uptime24h[23].OnlinePct = 100
					if uptime24hPct < 0 {
						uptime24hPct = 100
					}
				}
			} else {
				uptime24h, uptime24hPct = buildUptimeBuckets(nil, now, "24h", online)
			}
		}

		nodesOut = append(nodesOut, model.NodeTelemetry{
			ID:              st.meta.ID,
			Name:            st.meta.Name,
			GroupName:       st.meta.GroupName,
			Region:          st.meta.Region,
			OS:              osLabel,
			Arch:            st.detectedArch,
			SortOrder:       st.meta.SortOrder,
			Status:          status,
			IsMock:          st.isMock,
			LastSeen:        lastSeenUnix,
			Latest:          latestPtr,
			History:         history,
			TrafficTotalIn:  totalIn,
			TrafficTotalOut: totalOut,
			Uptime24hPct:    uptime24hPct,
			Uptime24h:       uptime24h,
		})
	}
	h.mu.RUnlock()

	groupRank := make(map[string]int, len(groupOrderCopy))
	for idx, g := range groupOrderCopy {
		groupRank[g] = idx
	}
	rankOf := func(g string) int {
		if r, ok := groupRank[g]; ok {
			return r
		}
		return len(groupOrderCopy) + 1000
	}

	sort.Slice(nodesOut, func(i, j int) bool {
		if nodesOut[i].IsMock != nodesOut[j].IsMock {
			return !nodesOut[i].IsMock // Real nodes appear before mock nodes.
		}
		gi := strings.TrimSpace(nodesOut[i].GroupName)
		if gi == "" {
			gi = "Default"
		}
		gj := strings.TrimSpace(nodesOut[j].GroupName)
		if gj == "" {
			gj = "Default"
		}
		if gi != gj {
			ri, rj := rankOf(gi), rankOf(gj)
			if ri != rj {
				return ri < rj
			}
			return gi < gj
		}
		if nodesOut[i].SortOrder != nodesOut[j].SortOrder {
			return nodesOut[i].SortOrder < nodesOut[j].SortOrder
		}
		return nodesOut[i].Name < nodesOut[j].Name
	})

	return model.TelemetryBroadcast{
		Type:       "telemetry_snapshot",
		Timestamp:  now.Unix(),
		Summary:    summary,
		GroupOrder: groupOrderCopy,
		Nodes:      nodesOut,
	}
}

// Subscribe registers a WebSocket listener and returns a cleanup unsubscribe function.
func (h *Hub) Subscribe() (*Subscriber, func()) {
	sub := &Subscriber{
		C: make(chan []byte, 8),
	}
	h.mu.Lock()
	h.subscribers[sub] = struct{}{}
	h.mu.Unlock()

	unsubscribe := func() {
		h.mu.Lock()
		if _, exists := h.subscribers[sub]; exists {
			delete(h.subscribers, sub)
			close(sub.C)
		}
		h.mu.Unlock()
	}
	return sub, unsubscribe
}

// Start runs the periodic telemetry broadcast loop and SQLite persistence flusher until ctx is canceled.
func (h *Hub) Start(ctx context.Context) {
	h.mu.RLock()
	broadcastInterval := h.broadcastInterval
	flushInterval := h.flushInterval
	retentionDays := h.retentionDays
	hasPersistence := h.persistence != nil
	h.mu.RUnlock()

	broadcastTicker := time.NewTicker(broadcastInterval)
	defer broadcastTicker.Stop()

	var flushCh <-chan time.Time
	var pruneCh <-chan time.Time
	if hasPersistence {
		flushTicker := time.NewTicker(flushInterval)
		defer flushTicker.Stop()
		flushCh = flushTicker.C

		pruneTicker := time.NewTicker(6 * time.Hour)
		defer pruneTicker.Stop()
		pruneCh = pruneTicker.C
	}

	for {
		select {
		case <-ctx.Done():
			if hasPersistence {
				flushCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
				_ = h.FlushMetrics(flushCtx)
				cancel()
			}
			return
		case <-broadcastTicker.C:
			h.BroadcastNow()
		case <-flushCh:
			flushCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
			if err := h.FlushMetrics(flushCtx); err != nil {
				log.Printf("telemetry flush error: %v", err)
			}
			cancel()
		case <-pruneCh:
			h.mu.RLock()
			p := h.persistence
			h.mu.RUnlock()
			if p != nil {
				pruneCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
				if err := p.PruneOldMetrics(pruneCtx, retentionDays); err != nil {
					log.Printf("telemetry prune error: %v", err)
				}
				cancel()
			}
		}
	}
}

// BroadcastNow serializes the latest snapshot and fans it out to all connected subscribers.
func (h *Hub) BroadcastNow() {
	h.mu.RLock()
	subCount := len(h.subscribers)
	h.mu.RUnlock()
	if subCount == 0 {
		return
	}

	payload, err := json.Marshal(h.Snapshot())
	if err != nil {
		return
	}

	h.broadcastRaw(payload)
}

// BroadcastDataSync pushes a lightweight data-revision notification to connected browser tabs
// so other tabs/devices silently re-sync without requiring a manual page refresh.
func (h *Hub) BroadcastDataSync(revision int64, scope string) {
	h.mu.RLock()
	subCount := len(h.subscribers)
	h.mu.RUnlock()
	if subCount == 0 {
		return
	}

	payload, err := json.Marshal(map[string]any{
		"type":      "data_sync",
		"revision":  revision,
		"scope":     scope,
		"timestamp": time.Now().Unix(),
	})
	if err != nil {
		return
	}
	h.broadcastRaw(payload)
}

// BroadcastFaviconUpdated notifies open browser tabs immediately when the browser extension
// uploads or purges a cached icon so bookmark tiles update live without reloading.
func (h *Hub) BroadcastFaviconUpdated(origin string) {
	h.mu.RLock()
	subCount := len(h.subscribers)
	h.mu.RUnlock()
	if subCount == 0 {
		return
	}

	payload, err := json.Marshal(map[string]any{
		"type":      "favicon_updated",
		"origin":    origin,
		"timestamp": time.Now().Unix(),
	})
	if err != nil {
		return
	}
	h.broadcastRaw(payload)
}

func (h *Hub) broadcastRaw(payload []byte) {
	h.mu.RLock()
	for sub := range h.subscribers {
		select {
		case sub.C <- payload:
		default:
		}
	}
	h.mu.RUnlock()
}

func round1(v float64) float64 {
	return math.Round(v*10) / 10
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}
