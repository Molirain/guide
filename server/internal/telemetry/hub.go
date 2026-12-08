package telemetry

import (
	"context"
	"encoding/json"
	"math"
	"sort"
	"sync"
	"time"

	"focusguide/server/internal/model"
)

const (
	DefaultRingCapacity      = 60
	DefaultOfflineTimeout    = 15 * time.Second
	DefaultBroadcastInterval = 2 * time.Second
)

type nodeState struct {
	meta     model.Node
	isMock   bool
	lastSeen time.Time
	ring     *RingBuffer[model.MetricReport]
}

// Subscriber receives marshaled TelemetryBroadcast frames.
type Subscriber struct {
	C chan []byte
}

// Hub maintains real-time node telemetry in memory and broadcasts snapshots to WebSocket subscribers.
type Hub struct {
	mu                sync.RWMutex
	nodes             map[string]*nodeState
	subscribers       map[*Subscriber]struct{}
	offlineTimeout    time.Duration
	broadcastInterval time.Duration
	ringCapacity      int
}

// NewHub creates a telemetry Hub with standard 60-sample ring buffers, 15s offline detection, and 2s broadcast cadence.
func NewHub() *Hub {
	return &Hub{
		nodes:             make(map[string]*nodeState),
		subscribers:       make(map[*Subscriber]struct{}),
		offlineTimeout:    DefaultOfflineTimeout,
		broadcastInterval: DefaultBroadcastInterval,
		ringCapacity:      DefaultRingCapacity,
	}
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

// SyncNode inserts or updates node metadata without resetting its existing metric buffer.
func (h *Hub) SyncNode(n model.Node, isMock bool) {
	h.mu.Lock()
	defer h.mu.Unlock()

	sanitized := n
	sanitized.Token = "" // Never retain raw agent token in public telemetry state.

	if existing, ok := h.nodes[n.ID]; ok {
		existing.meta = sanitized
		existing.isMock = isMock
		return
	}
	h.nodes[n.ID] = &nodeState{
		meta:   sanitized,
		isMock: isMock,
		ring:   NewRingBuffer[model.MetricReport](h.ringCapacity),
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
		state.lastSeen = now
		state.ring.Push(report)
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

// Snapshot builds the complete fleet telemetry snapshot and compact history per node.
func (h *Hub) Snapshot() model.TelemetryBroadcast {
	now := time.Now()
	h.mu.RLock()
	offlineTimeout := h.offlineTimeout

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
				// Zero live throughput for offline display while keeping last known disk/specs.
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

		nodesOut = append(nodesOut, model.NodeTelemetry{
			ID:        st.meta.ID,
			Name:      st.meta.Name,
			GroupName: st.meta.GroupName,
			Region:    st.meta.Region,
			OS:        st.meta.OS,
			Status:    status,
			IsMock:    st.isMock,
			LastSeen:  lastSeenUnix,
			Latest:    latestPtr,
			History:   history,
		})
	}
	h.mu.RUnlock()

	sort.Slice(nodesOut, func(i, j int) bool {
		if nodesOut[i].IsMock != nodesOut[j].IsMock {
			return !nodesOut[i].IsMock // Real nodes appear before mock nodes.
		}
		if nodesOut[i].GroupName != nodesOut[j].GroupName {
			return nodesOut[i].GroupName < nodesOut[j].GroupName
		}
		return nodesOut[i].Name < nodesOut[j].Name
	})

	return model.TelemetryBroadcast{
		Type:      "telemetry_snapshot",
		Timestamp: now.Unix(),
		Summary:   summary,
		Nodes:     nodesOut,
	}
}

// Subscribe registers a WebSocket listener and returns a cleanup unsubscribe function.
func (h *Hub) Subscribe() (*Subscriber, func()) {
	sub := &Subscriber{
		C: make(chan []byte, 4),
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

// Start runs the periodic telemetry broadcast loop until ctx is canceled.
func (h *Hub) Start(ctx context.Context) {
	h.mu.RLock()
	interval := h.broadcastInterval
	h.mu.RUnlock()

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			h.BroadcastNow()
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

	h.mu.RLock()
	for sub := range h.subscribers {
		select {
		case sub.C <- payload:
		default:
			// Slow consumer: drop frame rather than blocking hub.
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
