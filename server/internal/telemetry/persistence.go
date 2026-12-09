package telemetry

import (
	"context"
	"math"
	"time"

	"focusguide/server/internal/model"
)

// MetricsPersistence defines the SQLite persistence operations required by the telemetry Hub.
type MetricsPersistence interface {
	UpsertMinuteAndHourMetrics(ctx context.Context, buckets []model.MetricBucket) error
	PruneOldMetrics(ctx context.Context, retentionDays int) error
	GetTrafficSummary(ctx context.Context, nodeID string, now time.Time) (model.TrafficSummary, error)
	GetAllTrafficTotals(ctx context.Context) (map[string][2]uint64, error)
	QueryMinuteMetrics(ctx context.Context, nodeID string, sinceTS int64) ([]model.MetricBucket, error)
	QueryHourMetrics(ctx context.Context, nodeID string, sinceTS int64) ([]model.MetricBucket, error)
}

type minuteAccumulator struct {
	samples         int
	cpuSum          float64
	cpuMax          float64
	memSum          float64
	diskPct         float64
	netInSum        uint64
	netOutSum       uint64
	netInMax        uint64
	netOutMax       uint64
	latencySum      float64
	trafficInDelta  uint64
	trafficOutDelta uint64
}

func (a *minuteAccumulator) add(report model.MetricReport, deltaIn, deltaOut uint64) {
	a.samples++
	a.cpuSum += report.CPUUsage
	if report.CPUUsage > a.cpuMax {
		a.cpuMax = report.CPUUsage
	}
	if report.MemTotal > 0 {
		a.memSum += float64(report.MemUsed) * 100.0 / float64(report.MemTotal)
	}
	if report.DiskTotal > 0 {
		a.diskPct = round1(float64(report.DiskUsed) * 100.0 / float64(report.DiskTotal))
	}
	a.netInSum += report.NetInSpeed
	a.netOutSum += report.NetOutSpeed
	if report.NetInSpeed > a.netInMax {
		a.netInMax = report.NetInSpeed
	}
	if report.NetOutSpeed > a.netOutMax {
		a.netOutMax = report.NetOutSpeed
	}
	a.latencySum += report.LatencyMs
	a.trafficInDelta += deltaIn
	a.trafficOutDelta += deltaOut
}

func (a *minuteAccumulator) toBucket(nodeID string, bucketTS int64, wasOnline bool) model.MetricBucket {
	b := model.MetricBucket{
		NodeID:          nodeID,
		TS:              bucketTS,
		TrafficInBytes:  a.trafficInDelta,
		TrafficOutBytes: a.trafficOutDelta,
		ExpectedTicks:   1,
	}
	if a.samples > 0 {
		n := float64(a.samples)
		b.CPUAvg = round1(a.cpuSum / n)
		b.CPUMax = round1(a.cpuMax)
		b.MemAvg = round1(a.memSum / n)
		b.DiskPct = a.diskPct
		b.NetInAvg = a.netInSum / uint64(a.samples)
		b.NetOutAvg = a.netOutSum / uint64(a.samples)
		b.NetInMax = a.netInMax
		b.NetOutMax = a.netOutMax
		b.LatencyAvg = round1(a.latencySum / n)
		b.OnlineTicks = 1
	} else if wasOnline {
		b.OnlineTicks = 1
	}
	return b
}

// buildUptimeBuckets maps hourly persisted metrics into fixed-width red/amber/green status bar slots.
func buildUptimeBuckets(hours []model.MetricBucket, now time.Time, rangeName string, liveOnline bool) ([]model.UptimeBucket, float64) {
	var slotCount int
	var slotSec int64
	var endBoundary int64

	switch rangeName {
	case "7d":
		slotCount = 28 // 6-hour buckets across 7 days
		slotSec = 6 * 3600
		endBoundary = ((now.Unix() / slotSec) + 1) * slotSec
	case "30d":
		slotCount = 30 // 1-day buckets across 30 days (aligned to local day)
		slotSec = 86400
		loc := now.Location()
		tomorrow := time.Date(now.Year(), now.Month(), now.Day()+1, 0, 0, 0, 0, loc)
		endBoundary = tomorrow.Unix()
	case "1y":
		slotCount = 52 // 7-day buckets across 364 days
		slotSec = 7 * 86400
		loc := now.Location()
		tomorrow := time.Date(now.Year(), now.Month(), now.Day()+1, 0, 0, 0, 0, loc)
		endBoundary = tomorrow.Unix()
	default: // "24h"
		slotCount = 24
		slotSec = 3600
		endBoundary = ((now.Unix() / 3600) + 1) * 3600
	}

	startBoundary := endBoundary - int64(slotCount)*slotSec
	slots := make([]model.UptimeBucket, slotCount)
	latWeighted := make([]float64, slotCount)
	latWeight := make([]int, slotCount)

	for i := 0; i < slotCount; i++ {
		s := startBoundary + int64(i)*slotSec
		slots[i] = model.UptimeBucket{
			TS:        s,
			EndTS:     s + slotSec,
			OnlinePct: -1,
		}
	}

	for _, h := range hours {
		if h.TS < startBoundary || h.TS >= endBoundary {
			continue
		}
		idx := int((h.TS - startBoundary) / slotSec)
		if idx < 0 || idx >= slotCount {
			continue
		}
		slots[idx].OnlineTicks += h.OnlineTicks
		slots[idx].ExpectedTicks += h.ExpectedTicks
		if h.OnlineTicks > 0 && h.LatencyAvg > 0 {
			latWeighted[idx] += h.LatencyAvg * float64(h.OnlineTicks)
			latWeight[idx] += h.OnlineTicks
		}
	}

	// Ensure a newly connected node immediately shows green on the current (rightmost) slot.
	if liveOnline && slotCount > 0 {
		last := slotCount - 1
		if slots[last].ExpectedTicks == 0 {
			slots[last].OnlineTicks = 1
			slots[last].ExpectedTicks = 1
		}
	}

	totalOnline := 0
	totalExpected := 0
	for i := range slots {
		if slots[i].ExpectedTicks > 0 {
			pct := float64(slots[i].OnlineTicks) * 100.0 / float64(slots[i].ExpectedTicks)
			if pct > 100 {
				pct = 100
			}
			slots[i].OnlinePct = round1(pct)
			totalOnline += slots[i].OnlineTicks
			totalExpected += slots[i].ExpectedTicks
		}
		if latWeight[i] > 0 {
			slots[i].AvgLatencyMs = round1(latWeighted[i] / float64(latWeight[i]))
		}
	}

	overall := -1.0
	if totalExpected > 0 {
		overall = round2(math.Min(100, float64(totalOnline)*100.0/float64(totalExpected)))
	}
	return slots, overall
}

// downsampleSeries merges chronological MetricBuckets into at most maxPoints evenly spaced buckets.
func downsampleSeries(raw []model.MetricBucket, maxPoints int) []model.MetricBucket {
	if len(raw) <= maxPoints || maxPoints <= 0 {
		return raw
	}
	groupSize := (len(raw) + maxPoints - 1) / maxPoints
	out := make([]model.MetricBucket, 0, maxPoints)

	for i := 0; i < len(raw); i += groupSize {
		end := i + groupSize
		if end > len(raw) {
			end = len(raw)
		}
		chunk := raw[i:end]
		merged := model.MetricBucket{
			TS: chunk[0].TS,
		}
		var weight float64
		var cpuSum, memSum, latSum float64
		var netInSum, netOutSum float64

		for _, b := range chunk {
			w := float64(b.OnlineTicks)
			if w <= 0 {
				w = 1
			}
			weight += w
			cpuSum += b.CPUAvg * w
			if b.CPUMax > merged.CPUMax {
				merged.CPUMax = b.CPUMax
			}
			memSum += b.MemAvg * w
			if b.DiskPct > 0 {
				merged.DiskPct = b.DiskPct
			}
			netInSum += float64(b.NetInAvg) * w
			netOutSum += float64(b.NetOutAvg) * w
			if b.NetInMax > merged.NetInMax {
				merged.NetInMax = b.NetInMax
			}
			if b.NetOutMax > merged.NetOutMax {
				merged.NetOutMax = b.NetOutMax
			}
			merged.TrafficInBytes += b.TrafficInBytes
			merged.TrafficOutBytes += b.TrafficOutBytes
			latSum += b.LatencyAvg * w
			merged.OnlineTicks += b.OnlineTicks
			merged.ExpectedTicks += b.ExpectedTicks
		}
		if weight > 0 {
			merged.CPUAvg = round1(cpuSum / weight)
			merged.MemAvg = round1(memSum / weight)
			merged.NetInAvg = uint64(netInSum / weight)
			merged.NetOutAvg = uint64(netOutSum / weight)
			merged.LatencyAvg = round1(latSum / weight)
		}
		out = append(out, merged)
	}
	return out
}

// buildMockMetricsResponse synthesizes smooth realistic history & status bars for mock nodes.
func buildMockMetricsResponse(st *nodeState, rangeName, uptimeRange string, now time.Time) model.NodeMetricsResponse {
	var seed uint64
	for _, ch := range st.meta.ID {
		seed = seed*31 + uint64(ch)
	}
	wave := func(step int, base, amp float64) float64 {
		phase := float64(seed%17) * 0.4
		v := base + math.Sin(float64(step)*0.32+phase)*amp + math.Cos(float64(step)*0.13+phase)*amp*0.45
		if v < 0 {
			return 0
		}
		return v
	}

	baseCPU := 22.0 + float64(seed%30)
	baseMem := 40.0 + float64(seed%28)
	baseIn := uint64((8 + seed%18) * 1024 * 1024)
	baseOut := uint64((2 + seed%7) * 1024 * 1024)
	baseLat := 35.0 + float64(seed%95)

	// Synthesize hourly history covering uptimeRange
	var hourSpan int
	switch uptimeRange {
	case "7d":
		hourSpan = 7 * 24
	case "30d":
		hourSpan = 30 * 24
	case "1y":
		hourSpan = 365 * 24
	default:
		hourSpan = 24
	}
	// Sample hourly points (step 1h for <=30d, 6h for 1y to keep mock generation instant)
	hourStep := 1
	if hourSpan > 720 {
		hourStep = 6
	}
	baseHour := (now.Unix() / 3600) * 3600
	mockHours := make([]model.MetricBucket, 0, hourSpan/hourStep)
	for h := hourSpan - 1; h >= 0; h -= hourStep {
		ts := baseHour - int64(h)*3600
		online := 60
		// Occasional brief mock blip for realistic status bar variation
		if (int(seed)+h)%97 == 0 {
			online = 54
		}
		mockHours = append(mockHours, model.MetricBucket{
			TS:            ts,
			LatencyAvg:    round1(wave(h, baseLat, 10)),
			OnlineTicks:   online,
			ExpectedTicks: 60,
		})
	}
	uptimeBuckets, uptimePct := buildUptimeBuckets(mockHours, now, uptimeRange, true)

	// Synthesize chart series for rangeName
	var series []model.MetricBucket
	if rangeName == "realtime" {
		raw := st.ring.Snapshot()
		series = ringToBuckets(raw)
	} else {
		var pts int
		var stepSec int64
		switch rangeName {
		case "1h":
			pts, stepSec = 60, 60
		case "7d":
			pts, stepSec = 112, 5400
		case "30d":
			pts, stepSec = 120, 6*3600
		case "1y":
			pts, stepSec = 120, 3*86400
		default: // "24h"
			pts, stepSec = 96, 900
		}
		series = make([]model.MetricBucket, 0, pts)
		for i := pts - 1; i >= 0; i-- {
			ts := now.Unix() - int64(i)*stepSec
			cpu := round1(math.Min(98, wave(i, baseCPU, 14)))
			mem := round1(math.Min(95, wave(i, baseMem, 6)))
			netIn := uint64(wave(i, float64(baseIn), float64(baseIn)*0.45))
			netOut := uint64(wave(i, float64(baseOut), float64(baseOut)*0.45))
			series = append(series, model.MetricBucket{
				TS:              ts,
				CPUAvg:          cpu,
				CPUMax:          round1(math.Min(100, cpu+8.5)),
				MemAvg:          mem,
				DiskPct:         42.0,
				NetInAvg:        netIn,
				NetOutAvg:       netOut,
				NetInMax:        uint64(float64(netIn) * 1.35),
				NetOutMax:       uint64(float64(netOut) * 1.35),
				TrafficInBytes:  netIn * uint64(stepSec),
				TrafficOutBytes: netOut * uint64(stepSec),
				LatencyAvg:      round1(wave(i, baseLat, 12)),
				OnlineTicks:     1,
				ExpectedTicks:   1,
			})
		}
	}

	const gb = uint64(1024 * 1024 * 1024)
	todayIn := (12 + seed%25) * gb
	todayOut := (4 + seed%11) * gb
	monthIn := todayIn * 16
	monthOut := todayOut * 16
	totalIn := monthIn * 7
	totalOut := monthOut * 7

	return model.NodeMetricsResponse{
		NodeID:        st.meta.ID,
		Range:         rangeName,
		UptimeRange:   uptimeRange,
		UptimePct:     uptimePct,
		Traffic: model.TrafficSummary{
			TodayIn:  todayIn,
			TodayOut: todayOut,
			MonthIn:  monthIn,
			MonthOut: monthOut,
			TotalIn:  totalIn,
			TotalOut: totalOut,
		},
		UptimeBuckets: uptimeBuckets,
		Series:        series,
	}
}

func ringToBuckets(raw []model.MetricReport) []model.MetricBucket {
	out := make([]model.MetricBucket, 0, len(raw))
	for _, r := range raw {
		memPct := 0.0
		if r.MemTotal > 0 {
			memPct = round1(float64(r.MemUsed) * 100.0 / float64(r.MemTotal))
		}
		diskPct := 0.0
		if r.DiskTotal > 0 {
			diskPct = round1(float64(r.DiskUsed) * 100.0 / float64(r.DiskTotal))
		}
		out = append(out, model.MetricBucket{
			TS:            r.Timestamp,
			CPUAvg:        r.CPUUsage,
			CPUMax:        r.CPUUsage,
			MemAvg:        memPct,
			DiskPct:       diskPct,
			NetInAvg:      r.NetInSpeed,
			NetOutAvg:     r.NetOutSpeed,
			NetInMax:      r.NetInSpeed,
			NetOutMax:     r.NetOutSpeed,
			LatencyAvg:    r.LatencyMs,
			OnlineTicks:   1,
			ExpectedTicks: 1,
		})
	}
	return out
}
