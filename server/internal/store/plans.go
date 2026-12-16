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

const (
	maxPlanTitleRunes = 200
	maxPlanNotesRunes = 4000
)

// ListPlans returns all planner items sorted by:
// pending first -> higher priority first -> shorter remaining time first (overdue -> earliest date/time -> no due date) -> created_at asc.
func (s *Store) ListPlans(ctx context.Context) ([]model.Plan, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id, title, category, priority, due_date, due_time, notes, completed, completed_at, created_at, updated_at
		 FROM plans
		 ORDER BY
		   completed ASC,
		   CASE priority
		     WHEN 'urgent' THEN 0
		     WHEN 'high' THEN 1
		     WHEN 'medium' THEN 2
		     ELSE 3
		   END ASC,
		   CASE WHEN due_date = '' THEN 1 ELSE 0 END ASC,
		   due_date ASC,
		   CASE WHEN due_time = '' THEN '23:59:59' ELSE due_time || ':00' END ASC,
		   created_at ASC`,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]model.Plan, 0)
	for rows.Next() {
		var p model.Plan
		var completed int
		if err := rows.Scan(
			&p.ID, &p.Title, &p.Category, &p.Priority,
			&p.DueDate, &p.DueTime, &p.Notes,
			&completed, &p.CompletedAt, &p.CreatedAt, &p.UpdatedAt,
		); err != nil {
			return nil, err
		}
		p.Completed = completed != 0
		items = append(items, p)
	}
	return items, rows.Err()
}

// GetPlan fetches a single plan by ID.
func (s *Store) GetPlan(ctx context.Context, id string) (model.Plan, error) {
	var p model.Plan
	var completed int
	err := s.db.QueryRowContext(ctx,
		`SELECT id, title, category, priority, due_date, due_time, notes, completed, completed_at, created_at, updated_at
		 FROM plans WHERE id = ?`, id,
	).Scan(
		&p.ID, &p.Title, &p.Category, &p.Priority,
		&p.DueDate, &p.DueTime, &p.Notes,
		&completed, &p.CompletedAt, &p.CreatedAt, &p.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	if err != nil {
		return p, err
	}
	p.Completed = completed != 0
	return p, nil
}

// CreatePlan inserts a new planner event/task/exam/homework.
func (s *Store) CreatePlan(ctx context.Context, p model.Plan) (model.Plan, error) {
	normalized, err := validateAndNormalizePlan(p)
	if err != nil {
		return p, err
	}
	p = normalized
	if p.ID == "" {
		p.ID = NewID()
	}
	now := time.Now().Unix()
	p.CreatedAt = now
	p.UpdatedAt = now
	if p.Completed && p.CompletedAt == 0 {
		p.CompletedAt = now
	}
	if !p.Completed {
		p.CompletedAt = 0
	}

	_, err = s.db.ExecContext(ctx,
		`INSERT INTO plans(id, title, category, priority, due_date, due_time, notes, completed, completed_at, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		p.ID, p.Title, p.Category, p.Priority, p.DueDate, p.DueTime, p.Notes,
		boolToInt(p.Completed), p.CompletedAt, p.CreatedAt, p.UpdatedAt,
	)
	if err == nil {
		s.bumpRevision(ctx, "plans")
	}
	return p, err
}

// PlanPatch supports partial updates for a planner item.
type PlanPatch struct {
	Title     *string `json:"title"`
	Category  *string `json:"category"`
	Priority  *string `json:"priority"`
	DueDate   *string `json:"due_date"`
	DueTime   *string `json:"due_time"`
	Notes     *string `json:"notes"`
	Completed *bool   `json:"completed"`
}

// UpdatePlan modifies an existing planner item.
func (s *Store) UpdatePlan(ctx context.Context, id string, patch PlanPatch) (model.Plan, error) {
	existing, err := s.GetPlan(ctx, id)
	if err != nil {
		return existing, err
	}
	if patch.Title != nil {
		existing.Title = *patch.Title
	}
	if patch.Category != nil {
		existing.Category = *patch.Category
	}
	if patch.Priority != nil {
		existing.Priority = *patch.Priority
	}
	if patch.DueDate != nil {
		existing.DueDate = *patch.DueDate
	}
	if patch.DueTime != nil {
		existing.DueTime = *patch.DueTime
	}
	if patch.Notes != nil {
		existing.Notes = *patch.Notes
	}

	now := time.Now().Unix()
	if patch.Completed != nil {
		if *patch.Completed && !existing.Completed {
			existing.CompletedAt = now
		} else if !*patch.Completed {
			existing.CompletedAt = 0
		}
		existing.Completed = *patch.Completed
	}

	normalized, err := validateAndNormalizePlan(existing)
	if err != nil {
		return existing, err
	}
	existing = normalized
	existing.UpdatedAt = now

	_, err = s.db.ExecContext(ctx,
		`UPDATE plans
		 SET title = ?, category = ?, priority = ?, due_date = ?, due_time = ?, notes = ?, completed = ?, completed_at = ?, updated_at = ?
		 WHERE id = ?`,
		existing.Title, existing.Category, existing.Priority, existing.DueDate, existing.DueTime,
		existing.Notes, boolToInt(existing.Completed), existing.CompletedAt, existing.UpdatedAt, id,
	)
	if err == nil {
		s.bumpRevision(ctx, "plans")
	}
	return existing, err
}

// DeletePlan removes a single plan by ID.
func (s *Store) DeletePlan(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM plans WHERE id = ?`, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	s.bumpRevision(ctx, "plans")
	return nil
}

// ClearCompletedPlans deletes all completed planner items and returns the number removed.
func (s *Store) ClearCompletedPlans(ctx context.Context) (int64, error) {
	res, err := s.db.ExecContext(ctx, `DELETE FROM plans WHERE completed = 1`)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	if n > 0 {
		s.bumpRevision(ctx, "plans")
	}
	return n, nil
}

func validateAndNormalizePlan(p model.Plan) (model.Plan, error) {
	p.Title = strings.TrimSpace(p.Title)
	if p.Title == "" {
		return p, fmt.Errorf("%w: title is required", ErrInvalid)
	}
	if runes := []rune(p.Title); len(runes) > maxPlanTitleRunes {
		p.Title = string(runes[:maxPlanTitleRunes])
	}

	cat, err := normalizePlanCategory(p.Category)
	if err != nil {
		return p, err
	}
	p.Category = cat

	prio, err := normalizePlanPriority(p.Priority)
	if err != nil {
		return p, err
	}
	p.Priority = prio

	p.DueDate = strings.TrimSpace(p.DueDate)
	if p.DueDate != "" {
		if !isStrictDate(p.DueDate) {
			return p, fmt.Errorf("%w: due_date must be YYYY-MM-DD", ErrInvalid)
		}
	}

	p.DueTime = strings.TrimSpace(p.DueTime)
	if p.DueDate == "" {
		p.DueTime = ""
	} else if p.DueTime != "" {
		if !isStrictTime(p.DueTime) {
			return p, fmt.Errorf("%w: due_time must be HH:mm", ErrInvalid)
		}
	}

	p.Notes = strings.TrimSpace(p.Notes)
	if runes := []rune(p.Notes); len(runes) > maxPlanNotesRunes {
		p.Notes = string(runes[:maxPlanNotesRunes])
	}

	return p, nil
}

func normalizePlanCategory(raw string) (string, error) {
	c := strings.ToLower(strings.TrimSpace(raw))
	if c == "" {
		return "task", nil
	}
	switch c {
	case "exam", "homework", "task", "event":
		return c, nil
	default:
		return "", fmt.Errorf("%w: category must be exam, homework, task, or event", ErrInvalid)
	}
}

func normalizePlanPriority(raw string) (string, error) {
	p := strings.ToLower(strings.TrimSpace(raw))
	if p == "" {
		return "medium", nil
	}
	switch p {
	case "urgent", "high", "medium", "low":
		return p, nil
	default:
		return "", fmt.Errorf("%w: priority must be urgent, high, medium, or low", ErrInvalid)
	}
}

func isStrictDate(v string) bool {
	if len(v) != 10 {
		return false
	}
	_, err := time.Parse("2006-01-02", v)
	return err == nil
}

func isStrictTime(v string) bool {
	if len(v) != 5 {
		return false
	}
	_, err := time.Parse("15:04", v)
	return err == nil
}
