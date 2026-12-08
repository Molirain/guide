package store

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"focusguide/server/internal/model"
)

// ListWallpapers returns uploaded custom wallpapers sorted newest first.
func (s *Store) ListWallpapers(ctx context.Context) ([]model.Wallpaper, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id, filename, original_name, mime_type, size_bytes, url, created_at
		 FROM wallpapers
		 ORDER BY created_at DESC`,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]model.Wallpaper, 0)
	for rows.Next() {
		var w model.Wallpaper
		if err := rows.Scan(&w.ID, &w.Filename, &w.OriginalName, &w.MimeType, &w.SizeBytes, &w.URL, &w.CreatedAt); err != nil {
			return nil, err
		}
		items = append(items, w)
	}
	return items, rows.Err()
}

// GetWallpaper fetches a wallpaper record by ID.
func (s *Store) GetWallpaper(ctx context.Context, id string) (model.Wallpaper, error) {
	var w model.Wallpaper
	err := s.db.QueryRowContext(ctx,
		`SELECT id, filename, original_name, mime_type, size_bytes, url, created_at
		 FROM wallpapers WHERE id = ?`, id,
	).Scan(&w.ID, &w.Filename, &w.OriginalName, &w.MimeType, &w.SizeBytes, &w.URL, &w.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return w, ErrNotFound
	}
	return w, err
}

// CreateWallpaper inserts metadata for an uploaded wallpaper.
func (s *Store) CreateWallpaper(ctx context.Context, w model.Wallpaper) (model.Wallpaper, error) {
	if w.ID == "" {
		w.ID = NewID()
	}
	if w.CreatedAt == 0 {
		w.CreatedAt = time.Now().Unix()
	}
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO wallpapers(id, filename, original_name, mime_type, size_bytes, url, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		w.ID, w.Filename, w.OriginalName, w.MimeType, w.SizeBytes, w.URL, w.CreatedAt,
	)
	return w, err
}

// DeleteWallpaper removes a wallpaper record and returns the removed record so the caller can clean up disk storage.
func (s *Store) DeleteWallpaper(ctx context.Context, id string) (model.Wallpaper, error) {
	existing, err := s.GetWallpaper(ctx, id)
	if err != nil {
		return existing, err
	}
	_, err = s.db.ExecContext(ctx, `DELETE FROM wallpapers WHERE id = ?`, id)
	return existing, err
}
