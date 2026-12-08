package telemetry

import (
	"context"
	"testing"
	"time"

	"focusguide/server/internal/model"
)

func TestRingBufferCapacityAndOrder(t *testing.T) {
	rb := NewRingBuffer[int](60)
	for i := 1; i <= 75; i++ {
		rb.Push(i)
	}

	if rb.Len() != 60 {
		t.Fatalf("expected len 60, got %d", rb.Len())
	}
	snap := rb.Snapshot()
	if len(snap) != 60 {
		t.Fatalf("expected snapshot len 60, got %d", len(snap))
	}
	if snap[0] != 16 || snap[59] != 75 {
		t.Fatalf("unexpected ring bounds: first=%d last=%d", snap[0], snap[59])
	}
	latest, ok := rb.Latest()
	if !ok || latest != 75 {
		t.Fatalf("expected latest 75, got %d (ok=%v)", latest, ok)
	}
}

func TestHubOnlineOfflineTimeout(t *testing.T) {
	hub := NewHub()
	hub.SetOfflineTimeout(80 * time.Millisecond)

	node := model.Node{
		ID:        "node-1",
		Name:      "Tokyo-01",
		GroupName: "Prod",
		Region:    "JP",
		OS:        "Debian 12",
	}
	hub.SyncNode(node, false)
	hub.RecordReport(node.ID, model.MetricReport{
		CPUUsage:    33.5,
		MemUsed:     2048,
		MemTotal:    4096,
		NetInSpeed:  1000,
		NetOutSpeed: 500,
	})

	snap := hub.Snapshot()
	if snap.Summary.TotalNodes != 1 || snap.Summary.OnlineNodes != 1 {
		t.Fatalf("expected 1/1 online, got %+v", snap.Summary)
	}
	if snap.Nodes[0].Status != "online" || snap.Summary.TotalNetInSpeed != 1000 {
		t.Fatalf("expected online node with net speed 1000, got %+v", snap.Nodes[0])
	}

	time.Sleep(110 * time.Millisecond)

	snapAfter := hub.Snapshot()
	if snapAfter.Summary.OnlineNodes != 0 || snapAfter.Nodes[0].Status != "offline" {
		t.Fatalf("expected node to expire offline, got %+v", snapAfter.Nodes[0])
	}
	if snapAfter.Nodes[0].Latest.NetInSpeed != 0 || snapAfter.Summary.TotalNetInSpeed != 0 {
		t.Fatalf("expected zeroed net speed for offline node")
	}
}

func TestStartMockNodes(t *testing.T) {
	hub := NewHub()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	StartMockNodes(ctx, hub)

	snap := hub.Snapshot()
	if snap.Summary.TotalNodes != 3 || snap.Summary.OnlineNodes != 3 {
		t.Fatalf("expected 3/3 mock nodes online, got %+v", snap.Summary)
	}
	for _, n := range snap.Nodes {
		if !n.IsMock {
			t.Fatalf("expected mock flag true for %s", n.ID)
		}
		if len(n.History) < 15 {
			t.Fatalf("expected prewarmed history >= 15 for %s, got %d", n.ID, len(n.History))
		}
	}
}
