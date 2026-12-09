package store

import (
	"context"
	"database/sql"
	"time"

	"focusguide/server/internal/model"
)

const upsertMetricsSQL = `
INSERT INTO %s (
	node_id, bucket_ts,
	cpu_avg, cpu_max, mem_avg, disk_pct,
	net_in_avg, net_out_avg, net_in_max, net_out_max,
	traffic_in_bytes, traffic_out_bytes,
	latency_avg, online_ticks, expected_ticks
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(node_id, bucket_ts) DO UPDATE SET
	cpu_avg = CASE
		WHEN (online_ticks + excluded.online_ticks) > 0
		THEN (cpu_avg * online_ticks + excluded.cpu_avg * excluded.online_ticks) / (online_ticks + excluded.online_ticks)
		ELSE cpu_avg
	END,
	cpu_max = MAX(cpu_max, excluded.cpu_max),
	mem_avg = CASE
		WHEN (online_ticks + excluded.online_ticks) > 0
		THEN (mem_avg * online_ticks + excluded.mem_avg * excluded.online_ticks) / (online_ticks + excluded.online_ticks)
		ELSE mem_avg
	END,
	disk_pct = CASE
		WHEN excluded.online_ticks > 0 THEN excluded.disk_pct
		ELSE disk_pct
	END,
	net_in_avg = CASE
		WHEN (online_ticks + excluded.online_ticks) > 0
		THEN CAST((net_in_avg * online_ticks + excluded.net_in_avg * excluded.online_ticks) / (online_ticks + excluded.online_ticks) AS INTEGER)
		ELSE net_in_avg
	END,
	net_out_avg = CASE
		WHEN (online_ticks + excluded.online_ticks) > 0
		THEN CAST((net_out_avg * online_ticks + excluded.net_out_avg * excluded.online_ticks) / (online_ticks + excluded.online_ticks) AS INTEGER)
		ELSE net_out_avg
	END,
	net_in_max = MAX(net_in_max, excluded.net_in_max),
	net_out_max = MAX(net_out_max, excluded.net_out_max),
	traffic_in_bytes = traffic_in_bytes + excluded.traffic_in_bytes,
	traffic_out_bytes = traffic_out_bytes + excluded.traffic_out_bytes,
	latency_avg = CASE
		WHEN (online_ticks + excluded.online_ticks) > 0
		THEN (latency_avg * online_ticks + excluded.latency_avg * excluded.online_ticks) / (online_ticks + excluded.online_ticks)
		ELSE latency_avg
	END,
	online_ticks = online_ticks + excluded.online_ticks,
	expected_ticks = expected_ticks + excluded.expected_ticks
`

// UpsertMinuteAndHourMetrics writes a batch of minute-level telemetry buckets into both
// node_metrics_min (24h fine resolution) and node_metrics_hour (1-year archive) atomically.
func (s *Store) UpsertMinuteAndHourMetrics(ctx context.Context, buckets []model.MetricBucket) error {
	if len(buckets) == 0 {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	minStmt, err := tx.PrepareContext(ctx, replaceTable(upsertMetricsSQL, "node_metrics_min"))
	if err != nil {
		return err
	}
	defer func() { _ = minStmt.Close() }()

	hourStmt, err := tx.PrepareContext(ctx, replaceTable(upsertMetricsSQL, "node_metrics_hour"))
	if err != nil {
		return err
	}
	defer func() { _ = hourStmt.Close() }()

	for _, b := range buckets {
		if b.NodeID == "" || b.TS <= 0 {
			continue
		}
		minTS := (b.TS / 60) * 60
		hourTS := (b.TS / 3600) * 3600

		if _, err := minStmt.ExecContext(ctx,
			b.NodeID, minTS,
			b.CPUAvg, b.CPUMax, b.MemAvg, b.DiskPct,
			int64(b.NetInAvg), int64(b.NetOutAvg), int64(b.NetInMax), int64(b.NetOutMax),
			int64(b.TrafficInBytes), int64(b.TrafficOutBytes),
			b.LatencyAvg, b.OnlineTicks, b.ExpectedTicks,
		); err != nil {
			return err
		}

		if _, err := hourStmt.ExecContext(ctx,
			b.NodeID, hourTS,
			b.CPUAvg, b.CPUMax, b.MemAvg, b.DiskPct,
			int64(b.NetInAvg), int64(b.NetOutAvg), int64(b.NetInMax), int64(b.NetOutMax),
			int64(b.TrafficInBytes), int64(b.TrafficOutBytes),
			b.LatencyAvg, b.OnlineTicks, b.ExpectedTicks,
		); err != nil {
			return err
		}
	}

	return tx.Commit()
}

// PruneOldMetrics deletes expired minute buckets (>26h) and hour buckets older than retentionDays.
func (s *Store) PruneOldMetrics(ctx context.Context, retentionDays int) error {
	if retentionDays <= 0 {
		retentionDays = 365
	}
	now := time.Now()
	minCutoff := now.Add(-26 * time.Hour).Unix()
	hourCutoff := now.AddDate(0, 0, -retentionDays).Unix()

	if _, err := s.db.ExecContext(ctx, `DELETE FROM node_metrics_min WHERE bucket_ts < ?`, minCutoff); err != nil {
		return err
	}
	if _, err := s.db.ExecContext(ctx, `DELETE FROM node_metrics_hour WHERE bucket_ts < ?`, hourCutoff); err != nil {
		return err
	}
	return nil
}

// GetAllTrafficTotals returns total retained RX/TX bytes per node from node_metrics_hour.
func (s *Store) GetAllTrafficTotals(ctx context.Context) (map[string][2]uint64, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT node_id, COALESCE(SUM(traffic_in_bytes), 0), COALESCE(SUM(traffic_out_bytes), 0)
		 FROM node_metrics_hour
		 GROUP BY node_id`,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	out := make(map[string][2]uint64)
	for rows.Next() {
		var id string
		var inB, outB int64
		if err := rows.Scan(&id, &inB, &outB); err != nil {
			return nil, err
		}
		if inB < 0 {
			inB = 0
		}
		if outB < 0 {
			outB = 0
		}
		out[id] = [2]uint64{uint64(inB), uint64(outB)}
	}
	return out, rows.Err()
}

// GetTrafficSummary computes today's, this month's, and total retained (up to 1 year) RX/TX traffic.
func (s *Store) GetTrafficSummary(ctx context.Context, nodeID string, now time.Time) (model.TrafficSummary, error) {
	var summary model.TrafficSummary

	loc := now.Location()
	startOfDay := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc).Unix()
	startOfMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, loc).Unix()

	var totalIn, totalOut, monthIn, monthOut, todayIn, todayOut sql.NullInt64
	err := s.db.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(traffic_in_bytes), 0),
			COALESCE(SUM(traffic_out_bytes), 0),
			COALESCE(SUM(CASE WHEN bucket_ts >= ? THEN traffic_in_bytes ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN bucket_ts >= ? THEN traffic_out_bytes ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN bucket_ts >= ? THEN traffic_in_bytes ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN bucket_ts >= ? THEN traffic_out_bytes ELSE 0 END), 0)
		FROM node_metrics_hour
		WHERE node_id = ?`,
		startOfMonth, startOfMonth, startOfDay, startOfDay, nodeID,
	).Scan(&totalIn, &totalOut, &monthIn, &monthOut, &todayIn, &todayOut)
	if err != nil {
		return summary, err
	}

	clampU64 := func(v sql.NullInt64) uint64 {
		if !v.Valid || v.Int64 < 0 {
			return 0
		}
		return uint64(v.Int64)
	}
	summary.TotalIn = clampU64(totalIn)
	summary.TotalOut = clampU64(totalOut)
	summary.MonthIn = clampU64(monthIn)
	summary.MonthOut = clampU64(monthOut)
	summary.TodayIn = clampU64(todayIn)
	summary.TodayOut = clampU64(todayOut)
	return summary, nil
}

// QueryMinuteMetrics loads 1-minute resolution points since sinceTS ordered chronologically.
func (s *Store) QueryMinuteMetrics(ctx context.Context, nodeID string, sinceTS int64) ([]model.MetricBucket, error) {
	return s.queryMetricTable(ctx, "node_metrics_min", nodeID, sinceTS)
}

// QueryHourMetrics loads 1-hour resolution points since sinceTS ordered chronologically.
func (s *Store) QueryHourMetrics(ctx context.Context, nodeID string, sinceTS int64) ([]model.MetricBucket, error) {
	return s.queryMetricTable(ctx, "node_metrics_hour", nodeID, sinceTS)
}

func (s *Store) queryMetricTable(ctx context.Context, table, nodeID string, sinceTS int64) ([]model.MetricBucket, error) {
	q := `SELECT bucket_ts, cpu_avg, cpu_max, mem_avg, disk_pct,
	             net_in_avg, net_out_avg, net_in_max, net_out_max,
	             traffic_in_bytes, traffic_out_bytes,
	             latency_avg, online_ticks, expected_ticks
	      FROM ` + table + `
	      WHERE node_id = ? AND bucket_ts >= ?
	      ORDER BY bucket_ts ASC`

	rows, err := s.db.QueryContext(ctx, q, nodeID, sinceTS)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]model.MetricBucket, 0, 64)
	for rows.Next() {
		var b model.MetricBucket
		var netInAvg, netOutAvg, netInMax, netOutMax, trIn, trOut int64
		if err := rows.Scan(
			&b.TS, &b.CPUAvg, &b.CPUMax, &b.MemAvg, &b.DiskPct,
			&netInAvg, &netOutAvg, &netInMax, &netOutMax,
			&trIn, &trOut,
			&b.LatencyAvg, &b.OnlineTicks, &b.ExpectedTicks,
		); err != nil {
			return nil, err
		}
		b.NetInAvg = nonNegU64(netInAvg)
		b.NetOutAvg = nonNegU64(netOutAvg)
		b.NetInMax = nonNegU64(netInMax)
		b.NetOutMax = nonNegU64(netOutMax)
		b.TrafficInBytes = nonNegU64(trIn)
		b.TrafficOutBytes = nonNegU64(trOut)
		items = append(items, b)
	}
	return items, rows.Err()
}

func nonNegU64(v int64) uint64 {
	if v < 0 {
		return 0
	}
	return uint64(v)
}

func replaceTable(tmpl, table string) string {
	// table is strictly an internal constant ("node_metrics_min" or "node_metrics_hour").
	for i := 0; i < len(tmpl)-1; i++ {
		if tmpl[i] == '%' && tmpl[i+1] == 's' {
			return tmpl[:i] + table + tmpl[i+2:]
		}
	}
	return tmpl
}
