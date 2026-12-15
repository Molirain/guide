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

// ListTodos returns all todos and notes ordered by pinned desc, sort_order asc, created_at desc.
func (s *Store) ListTodos(ctx context.Context) ([]model.Todo, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id, type, content, completed, pinned, sort_order, created_at, updated_at
		 FROM todos
		 ORDER BY pinned DESC, sort_order ASC, created_at DESC`,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]model.Todo, 0)
	for rows.Next() {
		var t model.Todo
		var completed, pinned int
		if err := rows.Scan(&t.ID, &t.Type, &t.Content, &completed, &pinned, &t.SortOrder, &t.CreatedAt, &t.UpdatedAt); err != nil {
			return nil, err
		}
		t.Completed = completed != 0
		t.Pinned = pinned != 0
		items = append(items, t)
	}
	return items, rows.Err()
}

// GetTodo fetches a single todo/note by ID.
func (s *Store) GetTodo(ctx context.Context, id string) (model.Todo, error) {
	var t model.Todo
	var completed, pinned int
	err := s.db.QueryRowContext(ctx,
		`SELECT id, type, content, completed, pinned, sort_order, created_at, updated_at
		 FROM todos WHERE id = ?`, id,
	).Scan(&t.ID, &t.Type, &t.Content, &completed, &pinned, &t.SortOrder, &t.CreatedAt, &t.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return t, ErrNotFound
	}
	if err != nil {
		return t, err
	}
	t.Completed = completed != 0
	t.Pinned = pinned != 0
	return t, nil
}

// CreateTodo inserts a new todo item or scratchpad note.
func (s *Store) CreateTodo(ctx context.Context, t model.Todo) (model.Todo, error) {
	t.Content = strings.TrimSpace(t.Content)
	if t.Content == "" {
		return t, fmt.Errorf("%w: content is required", ErrInvalid)
	}
	if t.Type == "" {
		t.Type = "todo"
	}
	if t.Type != "todo" && t.Type != "note" {
		return t, fmt.Errorf("%w: type must be todo or note", ErrInvalid)
	}
	if t.ID == "" {
		t.ID = NewID()
	}
	now := time.Now().Unix()
	t.CreatedAt = now
	t.UpdatedAt = now

	_, err := s.db.ExecContext(ctx,
		`INSERT INTO todos(id, type, content, completed, pinned, sort_order, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		t.ID, t.Type, t.Content, boolToInt(t.Completed), boolToInt(t.Pinned), t.SortOrder, t.CreatedAt, t.UpdatedAt,
	)
	if err == nil {
		s.bumpRevision(ctx, "todos")
	}
	return t, err
}

// TodoPatch supports partial updates for a todo or note.
type TodoPatch struct {
	Type      *string `json:"type"`
	Content   *string `json:"content"`
	Completed *bool   `json:"completed"`
	Pinned    *bool   `json:"pinned"`
	SortOrder *int    `json:"sort_order"`
}

// UpdateTodo modifies an existing todo or note.
func (s *Store) UpdateTodo(ctx context.Context, id string, patch TodoPatch) (model.Todo, error) {
	existing, err := s.GetTodo(ctx, id)
	if err != nil {
		return existing, err
	}
	if patch.Type != nil {
		if *patch.Type != "todo" && *patch.Type != "note" {
			return existing, fmt.Errorf("%w: type must be todo or note", ErrInvalid)
		}
		existing.Type = *patch.Type
	}
	if patch.Content != nil {
		c := strings.TrimSpace(*patch.Content)
		if c == "" {
			return existing, fmt.Errorf("%w: content cannot be empty", ErrInvalid)
		}
		existing.Content = c
	}
	if patch.Completed != nil {
		existing.Completed = *patch.Completed
	}
	if patch.Pinned != nil {
		existing.Pinned = *patch.Pinned
	}
	if patch.SortOrder != nil {
		existing.SortOrder = *patch.SortOrder
	}
	existing.UpdatedAt = time.Now().Unix()

	_, err = s.db.ExecContext(ctx,
		`UPDATE todos SET type = ?, content = ?, completed = ?, pinned = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
		existing.Type, existing.Content, boolToInt(existing.Completed), boolToInt(existing.Pinned), existing.SortOrder, existing.UpdatedAt, id,
	)
	if err == nil {
		s.bumpRevision(ctx, "todos")
	}
	return existing, err
}

// DeleteTodo removes a todo or note by ID.
func (s *Store) DeleteTodo(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM todos WHERE id = ?`, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	s.bumpRevision(ctx, "todos")
	return nil
}
