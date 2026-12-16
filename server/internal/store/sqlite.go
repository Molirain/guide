package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	_ "modernc.org/sqlite"

	"focusguide/server/internal/model"
)

var (
	ErrNotFound = errors.New("record not found")
	ErrConflict = errors.New("conflict")
	ErrInvalid  = errors.New("invalid input")
)

// Store wraps SQLite persistence for FocusGuide.
type Store struct {
	db         *sql.DB
	revMu      sync.RWMutex
	rev        int64
	onRevision func(rev int64, scope string)
}

// Open initializes the SQLite database at dbPath, runs idempotent migrations, and seeds initial defaults.
func Open(dbPath string) (*Store, error) {
	if dbPath != ":memory:" {
		if err := os.MkdirAll(filepath.Dir(dbPath), 0o755); err != nil {
			return nil, fmt.Errorf("create db parent dir: %w", err)
		}
	}

	dsn := dbPath
	if dbPath != ":memory:" {
		dsn = fmt.Sprintf("file:%s?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(ON)&_pragma=synchronous(NORMAL)", filepath.ToSlash(dbPath))
	} else {
		dsn = "file::memory:?cache=shared&_pragma=foreign_keys(ON)"
	}

	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	// Single writer connection prevents SQLITE_BUSY under concurrent Go requests.
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}

	s := &Store{db: db}
	if err := s.migrate(context.Background()); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("migrate sqlite: %w", err)
	}
	if err := s.seedDefaults(context.Background()); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("seed defaults: %w", err)
	}
	if err := s.loadRevision(context.Background()); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("load data revision: %w", err)
	}
	return s, nil
}

// Close closes the underlying database handle.
func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func (s *Store) migrate(ctx context.Context) error {
	stmts := []string{
		`PRAGMA foreign_keys = ON;`,
		`CREATE TABLE IF NOT EXISTS settings (
			key TEXT PRIMARY KEY,
			value TEXT NOT NULL,
			updated_at INTEGER NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS bookmarks (
			id TEXT PRIMARY KEY,
			parent_id TEXT REFERENCES bookmarks(id) ON DELETE SET NULL,
			type TEXT NOT NULL CHECK(type IN ('link', 'folder')),
			title TEXT NOT NULL,
			url TEXT NOT NULL DEFAULT '',
			icon_type TEXT NOT NULL DEFAULT 'auto',
			icon_value TEXT NOT NULL DEFAULT '',
			sort_order INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_bookmarks_parent_sort ON bookmarks(parent_id, sort_order);`,
		`CREATE TABLE IF NOT EXISTS todos (
			id TEXT PRIMARY KEY,
			type TEXT NOT NULL DEFAULT 'todo' CHECK(type IN ('todo', 'note')),
			content TEXT NOT NULL,
			completed INTEGER NOT NULL DEFAULT 0,
			pinned INTEGER NOT NULL DEFAULT 0,
			sort_order INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_todos_pin_sort ON todos(pinned DESC, sort_order ASC, created_at DESC);`,
		`CREATE TABLE IF NOT EXISTS countdowns (
			id TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			target_date TEXT NOT NULL,
			pinned INTEGER NOT NULL DEFAULT 0,
			sort_order INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_countdowns_pin_sort ON countdowns(pinned DESC, sort_order ASC);`,
		`CREATE TABLE IF NOT EXISTS plans (
			id TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			category TEXT NOT NULL DEFAULT 'task' CHECK(category IN ('exam', 'homework', 'task', 'event')),
			priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('urgent', 'high', 'medium', 'low')),
			due_date TEXT NOT NULL DEFAULT '',
			due_time TEXT NOT NULL DEFAULT '',
			notes TEXT NOT NULL DEFAULT '',
			completed INTEGER NOT NULL DEFAULT 0,
			completed_at INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_plans_status_due ON plans(completed ASC, due_date ASC, due_time ASC);`,
		`CREATE TABLE IF NOT EXISTS wallpapers (
			id TEXT PRIMARY KEY,
			filename TEXT NOT NULL,
			original_name TEXT NOT NULL,
			mime_type TEXT NOT NULL,
			size_bytes INTEGER NOT NULL,
			url TEXT NOT NULL,
			source TEXT NOT NULL DEFAULT 'upload',
			source_url TEXT NOT NULL DEFAULT '',
			created_at INTEGER NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS nodes (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			token TEXT NOT NULL UNIQUE,
			group_name TEXT NOT NULL DEFAULT 'Default',
			region TEXT NOT NULL DEFAULT '',
			os TEXT NOT NULL DEFAULT '',
			sort_order INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_nodes_token ON nodes(token);`,
		`CREATE TABLE IF NOT EXISTS node_metrics_min (
			node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
			bucket_ts INTEGER NOT NULL,
			cpu_avg REAL NOT NULL DEFAULT 0,
			cpu_max REAL NOT NULL DEFAULT 0,
			mem_avg REAL NOT NULL DEFAULT 0,
			disk_pct REAL NOT NULL DEFAULT 0,
			net_in_avg INTEGER NOT NULL DEFAULT 0,
			net_out_avg INTEGER NOT NULL DEFAULT 0,
			net_in_max INTEGER NOT NULL DEFAULT 0,
			net_out_max INTEGER NOT NULL DEFAULT 0,
			traffic_in_bytes INTEGER NOT NULL DEFAULT 0,
			traffic_out_bytes INTEGER NOT NULL DEFAULT 0,
			latency_avg REAL NOT NULL DEFAULT 0,
			online_ticks INTEGER NOT NULL DEFAULT 0,
			expected_ticks INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (node_id, bucket_ts)
		);`,
		`CREATE INDEX IF NOT EXISTS idx_metrics_min_ts ON node_metrics_min(bucket_ts);`,
		`CREATE TABLE IF NOT EXISTS node_metrics_hour (
			node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
			bucket_ts INTEGER NOT NULL,
			cpu_avg REAL NOT NULL DEFAULT 0,
			cpu_max REAL NOT NULL DEFAULT 0,
			mem_avg REAL NOT NULL DEFAULT 0,
			disk_pct REAL NOT NULL DEFAULT 0,
			net_in_avg INTEGER NOT NULL DEFAULT 0,
			net_out_avg INTEGER NOT NULL DEFAULT 0,
			net_in_max INTEGER NOT NULL DEFAULT 0,
			net_out_max INTEGER NOT NULL DEFAULT 0,
			traffic_in_bytes INTEGER NOT NULL DEFAULT 0,
			traffic_out_bytes INTEGER NOT NULL DEFAULT 0,
			latency_avg REAL NOT NULL DEFAULT 0,
			online_ticks INTEGER NOT NULL DEFAULT 0,
			expected_ticks INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (node_id, bucket_ts)
		);`,
		`CREATE INDEX IF NOT EXISTS idx_metrics_hour_ts ON node_metrics_hour(bucket_ts);`,
	}

	for _, stmt := range stmts {
		if _, err := s.db.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("exec migration: %w", err)
		}
	}

	// Forward-compatible column migrations for existing databases.
	if err := s.ensureColumn(ctx, "wallpapers", "source", "TEXT NOT NULL DEFAULT 'upload'"); err != nil {
		return err
	}
	if err := s.ensureColumn(ctx, "wallpapers", "source_url", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	if err := s.ensureColumn(ctx, "nodes", "sort_order", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	return nil
}

func (s *Store) ensureColumn(ctx context.Context, table, column, definition string) error {
	rows, err := s.db.QueryContext(ctx, fmt.Sprintf(`PRAGMA table_info(%s)`, table))
	if err != nil {
		return fmt.Errorf("inspect %s columns: %w", table, err)
	}
	defer func() { _ = rows.Close() }()

	exists := false
	for rows.Next() {
		var cid int
		var name, typ string
		var notnull, pk int
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &typ, &notnull, &dflt, &pk); err != nil {
			return err
		}
		if name == column {
			exists = true
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if exists {
		return nil
	}
	if _, err := s.db.ExecContext(ctx, fmt.Sprintf(`ALTER TABLE %s ADD COLUMN %s %s`, table, column, definition)); err != nil {
		return fmt.Errorf("add column %s.%s: %w", table, column, err)
	}
	return nil
}

func (s *Store) seedDefaults(ctx context.Context) error {
	now := time.Now().Unix()

	// Seed default app_config if absent.
	var exists int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(1) FROM settings WHERE key = 'app_config'`).Scan(&exists); err != nil {
		return err
	}
	if exists == 0 {
		raw, err := json.Marshal(model.DefaultAppConfig())
		if err != nil {
			return err
		}
		if _, err := s.db.ExecContext(ctx, `INSERT INTO settings(key, value, updated_at) VALUES ('app_config', ?, ?)`, string(raw), now); err != nil {
			return err
		}
	}

	// Seed starter bookmarks/countdown/todos once on a brand-new database.
	var seeded int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(1) FROM settings WHERE key = 'seeded_v1'`).Scan(&seeded); err != nil {
		return err
	}
	if seeded > 0 {
		return nil
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	folderDevID := "folder-dev"
	starterBookmarks := []model.Bookmark{
		{ID: "bm-github", Type: "link", Title: "GitHub", URL: "https://github.com", IconType: "auto", SortOrder: 0, CreatedAt: now, UpdatedAt: now},
		{ID: "bm-bilibili", Type: "link", Title: "Bilibili", URL: "https://www.bilibili.com", IconType: "auto", SortOrder: 1, CreatedAt: now, UpdatedAt: now},
		{ID: "bm-notion", Type: "link", Title: "Notion", URL: "https://www.notion.so", IconType: "auto", SortOrder: 2, CreatedAt: now, UpdatedAt: now},
		{ID: "bm-figma", Type: "link", Title: "Figma", URL: "https://www.figma.com", IconType: "auto", SortOrder: 3, CreatedAt: now, UpdatedAt: now},
		{ID: "bm-cloudflare", Type: "link", Title: "Cloudflare", URL: "https://dash.cloudflare.com", IconType: "auto", SortOrder: 4, CreatedAt: now, UpdatedAt: now},
		{ID: folderDevID, Type: "folder", Title: "开发工具", URL: "", IconType: "auto", SortOrder: 5, CreatedAt: now, UpdatedAt: now},
		{ID: "bm-mdn", ParentID: &folderDevID, Type: "link", Title: "MDN Docs", URL: "https://developer.mozilla.org", IconType: "auto", SortOrder: 0, CreatedAt: now, UpdatedAt: now},
		{ID: "bm-vercel", ParentID: &folderDevID, Type: "link", Title: "Vercel", URL: "https://vercel.com", IconType: "auto", SortOrder: 1, CreatedAt: now, UpdatedAt: now},
	}
	for _, b := range starterBookmarks {
		if _, err := tx.ExecContext(ctx,
			`INSERT OR IGNORE INTO bookmarks(id, parent_id, type, title, url, icon_type, icon_value, sort_order, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			b.ID, b.ParentID, b.Type, b.Title, b.URL, b.IconType, b.IconValue, b.SortOrder, b.CreatedAt, b.UpdatedAt,
		); err != nil {
			return err
		}
	}

	targetDate := time.Now().AddDate(0, 4, 0).Format("2006-01-02")
	if _, err := tx.ExecContext(ctx,
		`INSERT OR IGNORE INTO countdowns(id, title, target_date, pinned, sort_order, created_at, updated_at)
		 VALUES ('cd-default', '阶段目标冲刺', ?, 1, 0, ?, ?)`,
		targetDate, now, now,
	); err != nil {
		return err
	}

	if _, err := tx.ExecContext(ctx,
		`INSERT OR IGNORE INTO todos(id, type, content, completed, pinned, sort_order, created_at, updated_at)
		 VALUES ('todo-welcome', 'todo', '熟悉 FocusGuide 快捷搜索前缀（gh / bili）', 0, 1, 0, ?, ?)`,
		now, now,
	); err != nil {
		return err
	}

	if _, err := tx.ExecContext(ctx, `INSERT INTO settings(key, value, updated_at) VALUES ('seeded_v1', 'true', ?)`, now); err != nil {
		return err
	}

	return tx.Commit()
}

// NewID generates a 16-byte cryptographically random hex ID (32 chars).
func NewID() string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// NewToken generates a 32-byte cryptographically random hex token (64 chars).
func NewToken() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func boolToInt(v bool) int {
	if v {
		return 1
	}
	return 0
}
