package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"focusguide/server/internal/model"
)

// ListCountdowns returns all countdown entries ordered by pinned desc, sort_order asc.
func (s *Store) ListCountdowns(ctx context.Context) ([]model.Countdown, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id, title, target_date, pinned, sort_order, created_at, updated_at
		 FROM countdowns
		 ORDER BY pinned DESC, sort_order ASC, target_date ASC`,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]model.Countdown, 0)
	for rows.Next() {
		var c model.Countdown
		var pinned int
		if err := rows.Scan(&c.ID, &c.Title, &c.TargetDate, &pinned, &c.SortOrder, &c.CreatedAt, &c.UpdatedAt); err != nil {
			return nil, err
		}
		c.Pinned = pinned != 0
		items = append(items, c)
	}
	return items, rows.Err()
}

// GetCountdown fetches a single countdown by ID.
func (s *Store) GetCountdown(ctx context.Context, id string) (model.Countdown, error) {
	var c model.Countdown
	var pinned int
	err := s.db.QueryRowContext(ctx,
		`SELECT id, title, target_date, pinned, sort_order, created_at, updated_at
		 FROM countdowns WHERE id = ?`, id,
	).Scan(&c.ID, &c.Title, &c.TargetDate, &pinned, &c.SortOrder, &c.CreatedAt, &c.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return c, ErrNotFound
	}
	if err != nil {
		return c, err
	}
	c.Pinned = pinned != 0
	return c, nil
}

// CreateCountdown inserts a countdown; if pinned is true, unpins other countdowns atomically.
func (s *Store) CreateCountdown(ctx context.Context, c model.Countdown) (model.Countdown, error) {
	c.Title = strings.TrimSpace(c.Title)
	c.TargetDate = strings.TrimSpace(c.TargetDate)
	if c.Title == "" {
		return c, fmt.Errorf("%w: title is required", ErrInvalid)
	}
	if !isValidDate(c.TargetDate) {
		return c, fmt.Errorf("%w: target_date must be YYYY-MM-DD", ErrInvalid)
	}
	if c.ID == "" {
		c.ID = NewID()
	}
	now := time.Now().Unix()
	c.CreatedAt = now
	c.UpdatedAt = now

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return c, err
	}
	defer func() { _ = tx.Rollback() }()

	if c.Pinned {
		if _, err := tx.ExecContext(ctx, `UPDATE countdowns SET pinned = 0 WHERE pinned = 1`); err != nil {
			return c, err
		}
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO countdowns(id, title, target_date, pinned, sort_order, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		c.ID, c.Title, c.TargetDate, boolToInt(c.Pinned), c.SortOrder, c.CreatedAt, c.UpdatedAt,
	); err != nil {
		return c, err
	}
	if err := tx.Commit(); err != nil {
		return c, err
	}
	s.bumpRevision(ctx, "countdowns")
	return c, nil
}

// CountdownPatch supports partial countdown updates.
type CountdownPatch struct {
	Title      *string `json:"title"`
	TargetDate *string `json:"target_date"`
	Pinned     *bool   `json:"pinned"`
	SortOrder  *int    `json:"sort_order"`
}

// UpdateCountdown modifies a countdown and enforces single pinned countdown when pinned=true.
func (s *Store) UpdateCountdown(ctx context.Context, id string, patch CountdownPatch) (model.Countdown, error) {
	existing, err := s.GetCountdown(ctx, id)
	if err != nil {
		return existing, err
	}
	if patch.Title != nil {
		t := strings.TrimSpace(*patch.Title)
		if t == "" {
			return existing, fmt.Errorf("%w: title cannot be empty", ErrInvalid)
		}
		existing.Title = t
	}
	if patch.TargetDate != nil {
		d := strings.TrimSpace(*patch.TargetDate)
		if !isValidDate(d) {
			return existing, fmt.Errorf("%w: target_date must be YYYY-MM-DD", ErrInvalid)
		}
		existing.TargetDate = d
	}
	if patch.Pinned != nil {
		existing.Pinned = *patch.Pinned
	}
	if patch.SortOrder != nil {
		existing.SortOrder = *patch.SortOrder
	}
	existing.UpdatedAt = time.Now().Unix()

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return existing, err
	}
	defer func() { _ = tx.Rollback() }()

	if existing.Pinned {
		if _, err := tx.ExecContext(ctx, `UPDATE countdowns SET pinned = 0 WHERE id != ? AND pinned = 1`, id); err != nil {
			return existing, err
		}
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE countdowns SET title = ?, target_date = ?, pinned = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
		existing.Title, existing.TargetDate, boolToInt(existing.Pinned), existing.SortOrder, existing.UpdatedAt, id,
	); err != nil {
		return existing, err
	}
	if err := tx.Commit(); err != nil {
		return existing, err
	}
	s.bumpRevision(ctx, "countdowns")
	return existing, nil
}

// DeleteCountdown deletes a countdown entry by ID.
func (s *Store) DeleteCountdown(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM countdowns WHERE id = ?`, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	s.bumpRevision(ctx, "countdowns")
	return nil
}

func isValidDate(v string) bool {
	if _, err := time.Parse("2006-01-02", v); err == nil {
		return true
	}
	if _, err := time.Parse(time.RFC3339, v); err == nil {
		return true
	}
	return false
}
