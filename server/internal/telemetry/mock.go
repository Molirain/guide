package telemetry

import (
	"context"
	"math"
	"math/rand"
	"time"

	"focusguide/server/internal/model"
)

type mockNodeProfile struct {
	node      model.Node
	cores     int
	memTotal  uint64
	diskTotal uint64
	diskUsed  uint64

	cpu       float64
	memPct    float64
	netInMB   float64
	netOutMB  float64
	latencyMs float64
	uptime    uint64
}

// StartMockNodes registers 3 realistic mock nodes and streams smooth fluctuating metrics every 2 seconds.
func StartMockNodes(ctx context.Context, hub *Hub) {
	now := time.Now()
	const gb = uint64(1024 * 1024 * 1024)
	const mb = float64(1024 * 1024)

	profiles := []*mockNodeProfile{
		{
			node: model.Node{
				ID:        "mock-tokyo-01",
				Name:      "Tokyo-Edge-01",
				GroupName: "Production",
				Region:    "JP 东京",
				OS:        "Debian 12",
				CreatedAt: now.Unix(),
				UpdatedAt: now.Unix(),
			},
			cores:     4,
			memTotal:  8 * gb,
			diskTotal: 80 * gb,
			diskUsed:  288 * gb / 10,
			cpu:       24.6,
			memPct:    48.2,
			netInMB:   19.2,
			netOutMB:  4.8,
			latencyMs: 38.0,
			uptime:    42*86400 + 14*3600,
		},
		{
			node: model.Node{
				ID:        "mock-sg-02",
				Name:      "Singapore-Relay-02",
				GroupName: "Production",
				Region:    "SG 新加坡",
				OS:        "Ubuntu 24.04",
				CreatedAt: now.Unix(),
				UpdatedAt: now.Unix(),
			},
			cores:     2,
			memTotal:  4 * gb,
			diskTotal: 40 * gb,
			diskUsed:  216 * gb / 10,
			cpu:       58.4,
			memPct:    71.5,
			netInMB:   22.4,
			netOutMB:  6.1,
			latencyMs: 64.0,
			uptime:    18*86400 + 9*3600,
		},
		{
			node: model.Node{
				ID:        "mock-fra-03",
				Name:      "Frankfurt-Core-03",
				GroupName: "Europe",
				Region:    "DE 法兰克福",
				OS:        "Alpine 3.20",
				CreatedAt: now.Unix(),
				UpdatedAt: now.Unix(),
			},
			cores:     2,
			memTotal:  4 * gb,
			diskTotal: 50 * gb,
			diskUsed:  112 * gb / 10,
			cpu:       14.2,
			memPct:    29.8,
			netInMB:   4.2,
			netOutMB:  1.5,
			latencyMs: 142.0,
			uptime:    91*86400 + 3*3600,
		},
	}

	rng := rand.New(rand.NewSource(time.Now().UnixNano()))

	// Register nodes and pre-warm 15 historical points for smooth initial sparklines.
	for _, p := range profiles {
		hub.SyncNode(p.node, true)
		for i := 15; i >= 1; i-- {
			stepTime := now.Add(-time.Duration(i*2) * time.Second)
			sample := nextMockSample(p, rng, mb, stepTime.Unix())
			hub.RecordHistoricalReport(p.node.ID, sample, stepTime)
		}
	}

	go func() {
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case t := <-ticker.C:
				for _, p := range profiles {
					p.uptime += 2
					sample := nextMockSample(p, rng, mb, t.Unix())
					hub.RecordReport(p.node.ID, sample)
				}
			}
		}
	}()
}

func nextMockSample(p *mockNodeProfile, rng *rand.Rand, mb float64, ts int64) model.MetricReport {
	p.cpu = clampFloat(p.cpu+(rng.Float64()-0.48)*7.5, 4.0, 92.0)
	p.memPct = clampFloat(p.memPct+(rng.Float64()-0.5)*2.0, 18.0, 88.0)
	p.netInMB = clampFloat(p.netInMB+(rng.Float64()-0.5)*4.5, 0.4, 65.0)
	p.netOutMB = clampFloat(p.netOutMB+(rng.Float64()-0.5)*2.0, 0.2, 28.0)
	p.latencyMs = clampFloat(p.latencyMs+(rng.Float64()-0.5)*5.0, 12.0, 220.0)

	memUsed := uint64(math.Round(float64(p.memTotal) * (p.memPct / 100.0)))
	load1 := round2((p.cpu / 100.0) * float64(p.cores) * (0.8 + rng.Float64()*0.4))

	return model.MetricReport{
		CPUUsage:    round1(p.cpu),
		CPUCores:    p.cores,
		MemUsed:     memUsed,
		MemTotal:    p.memTotal,
		DiskUsed:    p.diskUsed,
		DiskTotal:   p.diskTotal,
		NetInSpeed:  uint64(p.netInMB * mb),
		NetOutSpeed: uint64(p.netOutMB * mb),
		Load1:       load1,
		Uptime:      p.uptime,
		LatencyMs:   round1(p.latencyMs),
		Timestamp:   ts,
	}
}

func clampFloat(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}
