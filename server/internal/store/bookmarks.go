package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"focusguide/server/internal/model"
)

// ListBookmarks returns all bookmarks and folders ordered by sort_order.
func (s *Store) ListBookmarks(ctx context.Context) ([]model.Bookmark, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id, parent_id, type, title, url, icon_type, icon_value, sort_order, created_at, updated_at
		 FROM bookmarks
		 ORDER BY COALESCE(parent_id, ''), sort_order ASC, created_at ASC`,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]model.Bookmark, 0)
	for rows.Next() {
		var b model.Bookmark
		var parentID sql.NullString
		if err := rows.Scan(&b.ID, &parentID, &b.Type, &b.Title, &b.URL, &b.IconType, &b.IconValue, &b.SortOrder, &b.CreatedAt, &b.UpdatedAt); err != nil {
			return nil, err
		}
		if parentID.Valid && parentID.String != "" {
			v := parentID.String
			b.ParentID = &v
		}
		items = append(items, b)
	}
	return items, rows.Err()
}

// GetBookmark fetches a single bookmark or folder by ID.
func (s *Store) GetBookmark(ctx context.Context, id string) (model.Bookmark, error) {
	var b model.Bookmark
	var parentID sql.NullString
	err := s.db.QueryRowContext(ctx,
		`SELECT id, parent_id, type, title, url, icon_type, icon_value, sort_order, created_at, updated_at
		 FROM bookmarks WHERE id = ?`, id,
	).Scan(&b.ID, &parentID, &b.Type, &b.Title, &b.URL, &b.IconType, &b.IconValue, &b.SortOrder, &b.CreatedAt, &b.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return b, ErrNotFound
	}
	if err != nil {
		return b, err
	}
	if parentID.Valid && parentID.String != "" {
		v := parentID.String
		b.ParentID = &v
	}
	return b, nil
}

// CreateBookmark inserts a new bookmark link or folder.
func (s *Store) CreateBookmark(ctx context.Context, b model.Bookmark) (model.Bookmark, error) {
	b.Title = strings.TrimSpace(b.Title)
	b.URL = strings.TrimSpace(b.URL)
	if b.Title == "" {
		return b, fmt.Errorf("%w: title is required", ErrInvalid)
	}
	if b.Type == "" {
		b.Type = "link"
	}
	if b.Type != "link" && b.Type != "folder" {
		return b, fmt.Errorf("%w: type must be link or folder", ErrInvalid)
	}
	if b.Type == "link" {
		if b.URL == "" {
			return b, fmt.Errorf("%w: url is required for link bookmark", ErrInvalid)
		}
		if !isSafeBookmarkURL(b.URL) {
			return b, fmt.Errorf("%w: bookmark url must use http:// or https://", ErrInvalid)
		}
	}
	if b.IconType == "" {
		b.IconType = "auto"
	}
	if !isSafeIconValue(b.IconType, b.IconValue) {
		return b, fmt.Errorf("%w: unsafe icon_value", ErrInvalid)
	}
	if b.ParentID != nil && strings.TrimSpace(*b.ParentID) == "" {
		b.ParentID = nil
	}
	if b.ParentID != nil {
		parent, err := s.GetBookmark(ctx, *b.ParentID)
		if err != nil {
			return b, fmt.Errorf("%w: parent folder not found", ErrInvalid)
		}
		if parent.Type != "folder" {
			return b, fmt.Errorf("%w: parent_id must reference a folder", ErrInvalid)
		}
	}

	if b.ID == "" {
		b.ID = NewID()
	}
	now := time.Now().Unix()
	b.CreatedAt = now
	b.UpdatedAt = now

	if b.SortOrder == 0 {
		var maxOrder sql.NullInt64
		if b.ParentID == nil {
			_ = s.db.QueryRowContext(ctx, `SELECT MAX(sort_order) FROM bookmarks WHERE parent_id IS NULL`).Scan(&maxOrder)
		} else {
			_ = s.db.QueryRowContext(ctx, `SELECT MAX(sort_order) FROM bookmarks WHERE parent_id = ?`, *b.ParentID).Scan(&maxOrder)
		}
		if maxOrder.Valid {
			b.SortOrder = int(maxOrder.Int64) + 1
		}
	}

	_, err := s.db.ExecContext(ctx,
		`INSERT INTO bookmarks(id, parent_id, type, title, url, icon_type, icon_value, sort_order, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		b.ID, b.ParentID, b.Type, b.Title, b.URL, b.IconType, b.IconValue, b.SortOrder, b.CreatedAt, b.UpdatedAt,
	)
	if err == nil {
		s.bumpRevision(ctx, "bookmarks")
	}
	return b, err
}

// UpdateBookmark modifies an existing bookmark or folder.
func (s *Store) UpdateBookmark(ctx context.Context, id string, patch model.Bookmark) (model.Bookmark, error) {
	existing, err := s.GetBookmark(ctx, id)
	if err != nil {
		return existing, err
	}

	if title := strings.TrimSpace(patch.Title); title != "" {
		existing.Title = title
	}
	if patch.Type == "link" || patch.Type == "folder" {
		existing.Type = patch.Type
	}
	if existing.Type == "link" {
		if u := strings.TrimSpace(patch.URL); u != "" {
			if !isSafeBookmarkURL(u) {
				return existing, fmt.Errorf("%w: bookmark url must use http:// or https://", ErrInvalid)
			}
			existing.URL = u
		}
	} else {
		existing.URL = ""
	}
	if patch.IconType != "" {
		existing.IconType = patch.IconType
	}
	if !isSafeIconValue(existing.IconType, patch.IconValue) {
		return existing, fmt.Errorf("%w: unsafe icon_value", ErrInvalid)
	}
	existing.IconValue = patch.IconValue
	existing.SortOrder = patch.SortOrder

	if patch.ParentID != nil {
		pid := strings.TrimSpace(*patch.ParentID)
		if pid == "" {
			existing.ParentID = nil
		} else {
			if pid == id {
				return existing, fmt.Errorf("%w: bookmark cannot be its own parent", ErrInvalid)
			}
			parent, err := s.GetBookmark(ctx, pid)
			if err != nil || parent.Type != "folder" {
				return existing, fmt.Errorf("%w: invalid parent folder", ErrInvalid)
			}
			existing.ParentID = &pid
		}
	} else {
		existing.ParentID = nil
	}

	existing.UpdatedAt = time.Now().Unix()
	_, err = s.db.ExecContext(ctx,
		`UPDATE bookmarks
		 SET parent_id = ?, type = ?, title = ?, url = ?, icon_type = ?, icon_value = ?, sort_order = ?, updated_at = ?
		 WHERE id = ?`,
		existing.ParentID, existing.Type, existing.Title, existing.URL, existing.IconType, existing.IconValue, existing.SortOrder, existing.UpdatedAt, id,
	)
	if err == nil {
		s.bumpRevision(ctx, "bookmarks")
	}
	return existing, err
}

// DeleteBookmark removes a bookmark or folder. Children of a deleted folder are moved to root (parent_id = NULL)
// unless deleteChildren is true.
func (s *Store) DeleteBookmark(ctx context.Context, id string, deleteChildren bool) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if deleteChildren {
		if _, err := tx.ExecContext(ctx, `DELETE FROM bookmarks WHERE parent_id = ?`, id); err != nil {
			return err
		}
	}
	res, err := tx.ExecContext(ctx, `DELETE FROM bookmarks WHERE id = ?`, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.bumpRevision(ctx, "bookmarks")
	return nil
}

// ReorderBookmarks updates sort_order and parent_id for multiple bookmarks atomically.
func (s *Store) ReorderBookmarks(ctx context.Context, items []model.BookmarkReorderItem) error {
	if len(items) == 0 {
		return nil
	}

	all, err := s.ListBookmarks(ctx)
	if err != nil {
		return err
	}
	byID := make(map[string]model.Bookmark, len(all))
	parentMap := make(map[string]*string, len(all))
	for _, b := range all {
		byID[b.ID] = b
		parentMap[b.ID] = b.ParentID
	}

	// Validate updates and construct candidate parent graph for cycle detection.
	for _, item := range items {
		if _, ok := byID[item.ID]; !ok {
			return fmt.Errorf("%w: bookmark %s not found", ErrNotFound, item.ID)
		}
		var normalizedParent *string
		if item.ParentID != nil && strings.TrimSpace(*item.ParentID) != "" {
			pid := strings.TrimSpace(*item.ParentID)
			if pid == item.ID {
				return fmt.Errorf("%w: bookmark cannot be nested in itself", ErrInvalid)
			}
			p, ok := byID[pid]
			if !ok || p.Type != "folder" {
				return fmt.Errorf("%w: parent %s is not a valid folder", ErrInvalid, pid)
			}
			normalizedParent = &pid
		}
		parentMap[item.ID] = normalizedParent
	}

	// Detect cycles in parentMap.
	for id := range parentMap {
		visited := map[string]bool{id: true}
		curr := parentMap[id]
		for curr != nil {
			if visited[*curr] {
				return fmt.Errorf("%w: circular folder nesting detected", ErrInvalid)
			}
			visited[*curr] = true
			curr = parentMap[*curr]
		}
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	now := time.Now().Unix()
	stmt, err := tx.PrepareContext(ctx, `UPDATE bookmarks SET parent_id = ?, sort_order = ?, updated_at = ? WHERE id = ?`)
	if err != nil {
		return err
	}
	defer func() { _ = stmt.Close() }()

	for _, item := range items {
		if _, err := stmt.ExecContext(ctx, parentMap[item.ID], item.SortOrder, now, item.ID); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.bumpRevision(ctx, "bookmarks")
	return nil
}

func isSafeBookmarkURL(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	if !strings.Contains(trimmed, "://") {
		// Reject schemes like javascript:alert(1) or data:text/html
		if strings.Contains(trimmed, ":") && !strings.HasPrefix(trimmed, "/") {
			return false
		}
		trimmed = "https://" + trimmed
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return false
	}
	scheme := strings.ToLower(u.Scheme)
	return (scheme == "http" || scheme == "https") && u.Host != ""
}

func isSafeIconValue(iconType, raw string) bool {
	val := strings.TrimSpace(raw)
	if val == "" {
		return true
	}
	switch iconType {
	case "url":
		if strings.HasPrefix(val, "/uploads/") {
			return true
		}
		return isSafeBookmarkURL(val)
	case "upload":
		lower := strings.ToLower(val)
		if strings.HasPrefix(val, "/uploads/") {
			return true
		}
		return strings.HasPrefix(lower, "data:image/") && !strings.Contains(lower, "data:image/svg+xml") || strings.HasPrefix(lower, "data:image/svg+xml;base64,")
	default:
		return true
	}
}
