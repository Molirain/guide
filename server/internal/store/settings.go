package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"focusguide/server/internal/model"
)

const appConfigKey = "app_config"

// GetConfig reads the global AppConfig JSON, merging onto defaults for forward compatibility.
func (s *Store) GetConfig(ctx context.Context) (model.AppConfig, error) {
	cfg := model.DefaultAppConfig()
	var raw string
	err := s.db.QueryRowContext(ctx, `SELECT value FROM settings WHERE key = ?`, appConfigKey).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return cfg, nil
	}
	if err != nil {
		return cfg, err
	}
	if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
		return model.DefaultAppConfig(), fmt.Errorf("unmarshal app_config: %w", err)
	}
	return normalizeConfig(cfg), nil
}

// SaveConfig validates and stores the global AppConfig JSON.
func (s *Store) SaveConfig(ctx context.Context, cfg model.AppConfig) (model.AppConfig, error) {
	cfg = normalizeConfig(cfg)
	raw, err := json.Marshal(cfg)
	if err != nil {
		return cfg, err
	}
	now := time.Now().Unix()
	_, err = s.db.ExecContext(ctx,
		`INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
		appConfigKey, string(raw), now,
	)
	if err == nil {
		s.bumpRevision(ctx, "config")
	}
	return cfg, err
}

// ExportAll builds a complete portable backup bundle.
func (s *Store) ExportAll(ctx context.Context) (model.ExportBundle, error) {
	cfg, err := s.GetConfig(ctx)
	if err != nil {
		return model.ExportBundle{}, err
	}
	bookmarks, err := s.ListBookmarks(ctx)
	if err != nil {
		return model.ExportBundle{}, err
	}
	todos, err := s.ListTodos(ctx)
	if err != nil {
		return model.ExportBundle{}, err
	}
	countdowns, err := s.ListCountdowns(ctx)
	if err != nil {
		return model.ExportBundle{}, err
	}
	plans, err := s.ListPlans(ctx)
	if err != nil {
		return model.ExportBundle{}, err
	}
	return model.ExportBundle{
		Version:    2,
		ExportedAt: time.Now().Unix(),
		Config:     cfg,
		Bookmarks:  bookmarks,
		Todos:      todos,
		Countdowns: countdowns,
		Plans:      plans,
	}, nil
}

// ImportAll atomically replaces config, bookmarks, todos, and countdowns from an ExportBundle.
func (s *Store) ImportAll(ctx context.Context, bundle model.ExportBundle) error {
	now := time.Now().Unix()
	cfg := normalizeConfig(bundle.Config)
	rawCfg, err := json.Marshal(cfg)
	if err != nil {
		return err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx,
		`INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
		appConfigKey, string(rawCfg), now,
	); err != nil {
		return err
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM bookmarks`); err != nil {
		return err
	}

	// Insert folders first so parent_id FK references are always satisfied.
	idSet := make(map[string]struct{}, len(bundle.Bookmarks))
	for i := range bundle.Bookmarks {
		if bundle.Bookmarks[i].ID == "" {
			bundle.Bookmarks[i].ID = NewID()
		}
		if bundle.Bookmarks[i].Type != "folder" {
			bundle.Bookmarks[i].Type = "link"
			if !isSafeBookmarkURL(bundle.Bookmarks[i].URL) {
				return fmt.Errorf("%w: unsafe bookmark url %q in import bundle", ErrInvalid, bundle.Bookmarks[i].URL)
			}
		}
		if bundle.Bookmarks[i].IconType == "" {
			bundle.Bookmarks[i].IconType = "auto"
		}
		if !isSafeIconValue(bundle.Bookmarks[i].IconType, bundle.Bookmarks[i].IconValue) {
			bundle.Bookmarks[i].IconType = "auto"
			bundle.Bookmarks[i].IconValue = ""
		}
		if bundle.Bookmarks[i].CreatedAt == 0 {
			bundle.Bookmarks[i].CreatedAt = now
		}
		bundle.Bookmarks[i].UpdatedAt = now
		idSet[bundle.Bookmarks[i].ID] = struct{}{}
	}

	// Pass 1: insert all items with NULL parent_id to avoid arbitrary nesting order FK failures.
	for _, b := range bundle.Bookmarks {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO bookmarks(id, parent_id, type, title, url, icon_type, icon_value, sort_order, created_at, updated_at)
			 VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
			b.ID, b.Type, b.Title, b.URL, b.IconType, b.IconValue, b.SortOrder, b.CreatedAt, b.UpdatedAt,
		); err != nil {
			return err
		}
	}
	// Pass 2: restore valid parent_id links.
	for _, b := range bundle.Bookmarks {
		if b.ParentID != nil && *b.ParentID != "" && *b.ParentID != b.ID {
			if _, ok := idSet[*b.ParentID]; ok {
				if _, err := tx.ExecContext(ctx, `UPDATE bookmarks SET parent_id = ? WHERE id = ?`, *b.ParentID, b.ID); err != nil {
					return err
				}
			}
		}
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM todos`); err != nil {
		return err
	}
	for _, t := range bundle.Todos {
		id := t.ID
		if id == "" {
			id = NewID()
		}
		typ := t.Type
		if typ != "note" {
			typ = "todo"
		}
		created := t.CreatedAt
		if created == 0 {
			created = now
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO todos(id, type, content, completed, pinned, sort_order, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			id, typ, t.Content, boolToInt(t.Completed), boolToInt(t.Pinned), t.SortOrder, created, now,
		); err != nil {
			return err
		}
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM countdowns`); err != nil {
		return err
	}
	for _, c := range bundle.Countdowns {
		id := c.ID
		if id == "" {
			id = NewID()
		}
		created := c.CreatedAt
		if created == 0 {
			created = now
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO countdowns(id, title, target_date, pinned, sort_order, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
			id, c.Title, c.TargetDate, boolToInt(c.Pinned), c.SortOrder, created, now,
		); err != nil {
			return err
		}
	}

	// Only replace plans when the backup bundle includes a plans array (keeps v1 backups non-destructive).
	if bundle.Plans != nil {
		if _, err := tx.ExecContext(ctx, `DELETE FROM plans`); err != nil {
			return err
		}
		for _, p := range bundle.Plans {
			normalized, err := validateAndNormalizePlan(p)
			if err != nil {
				continue
			}
			if normalized.ID == "" {
				normalized.ID = NewID()
			}
			created := normalized.CreatedAt
			if created == 0 {
				created = now
			}
			completedAt := normalized.CompletedAt
			if normalized.Completed && completedAt == 0 {
				completedAt = now
			}
			if !normalized.Completed {
				completedAt = 0
			}
			if _, err := tx.ExecContext(ctx,
				`INSERT INTO plans(id, title, category, priority, due_date, due_time, notes, completed, completed_at, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				normalized.ID, normalized.Title, normalized.Category, normalized.Priority,
				normalized.DueDate, normalized.DueTime, normalized.Notes,
				boolToInt(normalized.Completed), completedAt, created, now,
			); err != nil {
				return err
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return err
	}
	s.bumpRevision(ctx, "all")
	return nil
}

func normalizeConfig(cfg model.AppConfig) model.AppConfig {
	def := model.DefaultAppConfig()
	cfg.SiteTitle = strings.TrimSpace(cfg.SiteTitle)
	if cfg.SiteTitle == "" {
		cfg.SiteTitle = def.SiteTitle
	} else if runes := []rune(cfg.SiteTitle); len(runes) > 80 {
		cfg.SiteTitle = string(runes[:80])
	}
	switch cfg.Theme {
	case "light", "dark", "system":
	default:
		cfg.Theme = def.Theme
	}
	switch cfg.Wallpaper.Mode {
	case "bing", "custom", "url":
	default:
		cfg.Wallpaper.Mode = def.Wallpaper.Mode
	}
	if cfg.Wallpaper.Blur < 0 {
		cfg.Wallpaper.Blur = 0
	} else if cfg.Wallpaper.Blur > 32 {
		cfg.Wallpaper.Blur = 32
	}
	if cfg.Wallpaper.Dim < 0 {
		cfg.Wallpaper.Dim = 0
	} else if cfg.Wallpaper.Dim > 80 {
		cfg.Wallpaper.Dim = 80
	}
	if cfg.Card.IconSize < 40 || cfg.Card.IconSize > 88 {
		cfg.Card.IconSize = def.Card.IconSize
	}
	if cfg.Card.BorderRadius < 0 || cfg.Card.BorderRadius > 32 {
		cfg.Card.BorderRadius = def.Card.BorderRadius
	}
	if cfg.Card.Columns < 3 || cfg.Card.Columns > 12 {
		cfg.Card.Columns = def.Card.Columns
	}
	if cfg.Card.GridMaxWidth < 560 || cfg.Card.GridMaxWidth > 2400 {
		cfg.Card.GridMaxWidth = def.Card.GridMaxWidth
	}
	if cfg.Card.GridMaxWidthPct < 50 || cfg.Card.GridMaxWidthPct > 100 {
		cfg.Card.GridMaxWidthPct = def.Card.GridMaxWidthPct
	}
	if cfg.Card.GapX < 8 || cfg.Card.GapX > 96 {
		cfg.Card.GapX = def.Card.GapX
	}
	if cfg.Card.GapY < 8 || cfg.Card.GapY > 80 {
		cfg.Card.GapY = def.Card.GapY
	}
	if cfg.Search.DefaultEngine == "" {
		cfg.Search.DefaultEngine = def.Search.DefaultEngine
	}
	if cfg.Search.SuggestionProvider != "bing" && cfg.Search.SuggestionProvider != "baidu" {
		cfg.Search.SuggestionProvider = def.Search.SuggestionProvider
	}
	if len(cfg.Search.Engines) == 0 {
		cfg.Search.Engines = def.Search.Engines
	} else {
		safeEngines := make([]model.SearchEngine, 0, len(cfg.Search.Engines))
		for _, eng := range cfg.Search.Engines {
			if isSafeBookmarkURL(strings.ReplaceAll(eng.URLTemplate, "%s", "test")) {
				safeEngines = append(safeEngines, eng)
			}
		}
		if len(safeEngines) == 0 {
			safeEngines = def.Search.Engines
		}
		cfg.Search.Engines = safeEngines
	}
	if cfg.Search.Bangs == nil {
		cfg.Search.Bangs = def.Search.Bangs
	} else {
		safeBangs := make([]model.SearchBang, 0, len(cfg.Search.Bangs))
		for _, bang := range cfg.Search.Bangs {
			if isSafeBookmarkURL(strings.ReplaceAll(bang.URLTemplate, "%s", "test")) {
				safeBangs = append(safeBangs, bang)
			}
		}
		cfg.Search.Bangs = safeBangs
	}
	if cfg.Weather.Unit != "F" {
		cfg.Weather.Unit = "C"
	}
	if cfg.Widgets.PomodoroMinutes <= 0 || cfg.Widgets.PomodoroMinutes > 180 {
		cfg.Widgets.PomodoroMinutes = def.Widgets.PomodoroMinutes
	}
	if cfg.Widgets.PomodoroShortBreak <= 0 || cfg.Widgets.PomodoroShortBreak > 60 {
		cfg.Widgets.PomodoroShortBreak = def.Widgets.PomodoroShortBreak
	}
	if cfg.Widgets.PomodoroLongBreak <= 0 || cfg.Widgets.PomodoroLongBreak > 90 {
		cfg.Widgets.PomodoroLongBreak = def.Widgets.PomodoroLongBreak
	}
	cfg.FaviconAllowHosts = normalizeHostAllowlist(cfg.FaviconAllowHosts)
	return cfg
}

func normalizeHostAllowlist(in []string) []string {
	out := make([]string, 0, len(in))
	seen := make(map[string]struct{}, len(in))
	for _, raw := range in {
		entry := cleanAllowHostPattern(raw)
		if entry == "" {
			continue
		}
		if _, dup := seen[entry]; dup {
			continue
		}
		seen[entry] = struct{}{}
		out = append(out, entry)
		if len(out) >= 50 {
			break
		}
	}
	return out
}

func cleanAllowHostPattern(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" {
		return ""
	}
	// Allow users to paste a full URL (e.g. https://vault.svc.molirain.com:8443/) and extract host cleanly.
	if strings.Contains(s, "://") {
		if u, err := url.Parse(s); err == nil && u.Hostname() != "" {
			s = strings.ToLower(u.Hostname())
		}
	} else {
		if slash := strings.IndexByte(s, '/'); slash >= 0 {
			s = s[:slash]
		}
		if colon := strings.IndexByte(s, ':'); colon >= 0 {
			s = s[:colon]
		}
	}
	s = strings.TrimSpace(s)
	if s == "" || s == "*" || s == "*." || len(s) > 253 {
		return ""
	}
	check := strings.TrimPrefix(s, "*.")
	if check == "" || strings.HasPrefix(check, ".") || strings.HasSuffix(check, ".") || strings.Contains(check, "..") {
		return ""
	}
	for _, ch := range check {
		if !((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '.' || ch == '-') {
			return ""
		}
	}
	return s
}
