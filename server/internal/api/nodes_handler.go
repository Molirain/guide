package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/gin-gonic/gin"

	"focusguide/server/internal/model"
	"focusguide/server/internal/store"
	"focusguide/server/internal/telemetry"
)

type NodesHandler struct {
	store          *store.Store
	hub            *telemetry.Hub
	allowedOrigins []string
}

func NewNodesHandler(st *store.Store, hub *telemetry.Hub, allowedOrigins []string) *NodesHandler {
	return &NodesHandler{
		store:          st,
		hub:            hub,
		allowedOrigins: allowedOrigins,
	}
}

type nodeWithStatus struct {
	model.Node
	Status string `json:"status"`
}

func (h *NodesHandler) List(c *gin.Context) {
	nodes, err := h.store.ListNodes(c.Request.Context())
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	out := make([]nodeWithStatus, 0, len(nodes))
	for _, n := range nodes {
		status := "offline"
		if h.hub.IsNodeOnline(n.ID) {
			status = "online"
		}
		out = append(out, nodeWithStatus{
			Node:   n,
			Status: status,
		})
	}
	ok(c, out)
}

func (h *NodesHandler) Create(c *gin.Context) {
	var req model.Node
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid node payload: "+err.Error())
		return
	}
	// Always force auto-generation of secure token on creation.
	req.Token = ""
	createdNode, err := h.store.CreateNode(c.Request.Context(), req)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	h.hub.SyncNode(createdNode, false)
	created(c, createdNode)
}

func (h *NodesHandler) Update(c *gin.Context) {
	id := c.Param("id")
	var patch store.NodePatch
	if err := c.ShouldBindJSON(&patch); err != nil {
		fail(c, http.StatusBadRequest, "invalid node patch: "+err.Error())
		return
	}
	updated, err := h.store.UpdateNode(c.Request.Context(), id, patch)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	h.hub.SyncNode(updated, false)
	ok(c, updated)
}

func (h *NodesHandler) Delete(c *gin.Context) {
	id := c.Param("id")
	if err := h.store.DeleteNode(c.Request.Context(), id); err != nil {
		handleStoreErr(c, err)
		return
	}
	h.hub.RemoveNode(id)
	ok(c, gin.H{"id": id, "deleted": true})
}

// Reorder persists custom server group ordering and/or per-node sort_order (and group reassignment).
func (h *NodesHandler) Reorder(c *gin.Context) {
	var req struct {
		GroupOrder *[]string               `json:"group_order"`
		Nodes      []model.NodeReorderItem `json:"nodes"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid reorder payload: "+err.Error())
		return
	}

	if len(req.Nodes) > 0 {
		if err := h.store.ReorderNodes(c.Request.Context(), req.Nodes); err != nil {
			handleStoreErr(c, err)
			return
		}
	}

	var savedGroupOrder []string
	if req.GroupOrder != nil {
		var err error
		savedGroupOrder, err = h.store.SaveNodeGroupOrder(c.Request.Context(), *req.GroupOrder)
		if err != nil {
			handleStoreErr(c, err)
			return
		}
		h.hub.SetGroupOrder(savedGroupOrder)
	} else {
		savedGroupOrder, _ = h.store.GetNodeGroupOrder(c.Request.Context())
	}

	allNodes, err := h.store.ListNodes(c.Request.Context())
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	out := make([]nodeWithStatus, 0, len(allNodes))
	for _, n := range allNodes {
		h.hub.SyncNode(n, false)
		status := "offline"
		if h.hub.IsNodeOnline(n.ID) {
			status = "online"
		}
		out = append(out, nodeWithStatus{
			Node:   n,
			Status: status,
		})
	}
	h.hub.BroadcastNow()

	ok(c, gin.H{
		"group_order": savedGroupOrder,
		"nodes":       out,
	})
}

// Snapshot returns the current telemetry snapshot over HTTP (public read-only, tokens stripped).
func (h *NodesHandler) Snapshot(c *gin.Context) {
	ok(c, h.hub.Snapshot())
}

// NodeMetrics returns historical downsampled charts, uptime status bars, and accumulated traffic for a node.
func (h *NodesHandler) NodeMetrics(c *gin.Context) {
	id := strings.TrimSpace(c.Param("id"))
	rangeName := strings.TrimSpace(c.DefaultQuery("range", "24h"))
	uptimeRange := strings.TrimSpace(c.DefaultQuery("uptime_range", "24h"))

	resp, found, err := h.hub.GetNodeMetrics(c.Request.Context(), id, rangeName, uptimeRange)
	if err != nil {
		handleStoreErr(c, err)
		return
	}
	if !found {
		fail(c, http.StatusNotFound, "node not found")
		return
	}
	ok(c, resp)
}

// AgentReport ingests a single HTTP POST telemetry sample authenticated by node token.
func (h *NodesHandler) AgentReport(c *gin.Context) {
	node, okAuth := h.authenticateAgent(c)
	if !okAuth {
		return
	}

	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64*1024)
	var report model.MetricReport
	if err := c.ShouldBindJSON(&report); err != nil {
		fail(c, http.StatusBadRequest, "invalid telemetry payload: "+err.Error())
		return
	}

	h.hub.SyncNode(node, false)
	h.hub.RecordReport(node.ID, report)
	ok(c, gin.H{
		"node_id":  node.ID,
		"accepted": true,
		"server_ts": time.Now().Unix(),
	})
}

// AgentWS upgrades a persistent WebSocket reporting stream from a probe agent.
func (h *NodesHandler) AgentWS(c *gin.Context) {
	node, okAuth := h.authenticateAgent(c)
	if !okAuth {
		return
	}

	conn, err := websocket.Accept(c.Writer, c.Request, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
	})
	if err != nil {
		return
	}
	defer func() { _ = conn.CloseNow() }()
	conn.SetReadLimit(64 * 1024)

	h.hub.SyncNode(node, false)
	ctx := c.Request.Context()

	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			_ = conn.Close(websocket.StatusNormalClosure, "closed")
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64*1024)
	var report model.MetricReport
		if err := json.Unmarshal(data, &report); err != nil {
			continue
		}
		h.hub.RecordReport(node.ID, report)
	}
}

// TelemetryWS streams fleet-wide telemetry snapshots to connected browser clients every 2 seconds.
func (h *NodesHandler) TelemetryWS(c *gin.Context) {
	if !isAllowedWSOrigin(c.Request, h.allowedOrigins) {
		fail(c, http.StatusForbidden, "origin not allowed")
		return
	}
	conn, err := websocket.Accept(c.Writer, c.Request, &websocket.AcceptOptions{
		InsecureSkipVerify: true, // Origin explicitly verified above via isAllowedWSOrigin
	})
	if err != nil {
		return
	}
	defer func() { _ = conn.CloseNow() }()

	ctx, cancel := context.WithCancel(c.Request.Context())
	defer cancel()

	// Drain incoming frames/pings so client disconnect is detected immediately.
	go func() {
		defer cancel()
		for {
			if _, _, readErr := conn.Read(ctx); readErr != nil {
				return
			}
		}
	}()

	sub, unsubscribe := h.hub.Subscribe()
	defer unsubscribe()

	// Send immediate snapshot upon connect so UI paints without waiting for next tick.
	if initial, err := json.Marshal(h.hub.Snapshot()); err == nil {
		writeCtx, writeCancel := context.WithTimeout(ctx, 5*time.Second)
		err = conn.Write(writeCtx, websocket.MessageText, initial)
		writeCancel()
		if err != nil {
			return
		}
	}

	for {
		select {
		case <-ctx.Done():
			_ = conn.Close(websocket.StatusNormalClosure, "bye")
			return
		case payload, open := <-sub.C:
			if !open {
				return
			}
			writeCtx, writeCancel := context.WithTimeout(ctx, 5*time.Second)
			err := conn.Write(writeCtx, websocket.MessageText, payload)
			writeCancel()
			if err != nil {
				return
			}
		}
	}
}

func (h *NodesHandler) authenticateAgent(c *gin.Context) (model.Node, bool) {
	token := extractAgentToken(c)
	if token == "" {
		fail(c, http.StatusUnauthorized, "missing node token")
		return model.Node{}, false
	}
	node, err := h.store.GetNodeByToken(c.Request.Context(), token)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			fail(c, http.StatusUnauthorized, "invalid node token")
		} else {
			handleStoreErr(c, err)
		}
		return model.Node{}, false
	}
	return node, true
}

func extractAgentToken(c *gin.Context) string {
	if h := strings.TrimSpace(c.GetHeader("X-Agent-Token")); h != "" {
		return h
	}
	authHeader := strings.TrimSpace(c.GetHeader("Authorization"))
	if len(authHeader) > 7 && strings.EqualFold(authHeader[:7], "Bearer ") {
		return strings.TrimSpace(authHeader[7:])
	}
	if q := strings.TrimSpace(c.Query("token")); q != "" {
		return q
	}
	return ""
}
