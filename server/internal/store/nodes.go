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

// ListNodes returns all registered monitoring nodes ordered by group_name, created_at.
func (s *Store) ListNodes(ctx context.Context) ([]model.Node, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id, name, token, group_name, region, os, created_at, updated_at
		 FROM nodes
		 ORDER BY group_name ASC, created_at ASC`,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]model.Node, 0)
	for rows.Next() {
		var n model.Node
		if err := rows.Scan(&n.ID, &n.Name, &n.Token, &n.GroupName, &n.Region, &n.OS, &n.CreatedAt, &n.UpdatedAt); err != nil {
			return nil, err
		}
		items = append(items, n)
	}
	return items, rows.Err()
}

// GetNode fetches a node by ID.
func (s *Store) GetNode(ctx context.Context, id string) (model.Node, error) {
	var n model.Node
	err := s.db.QueryRowContext(ctx,
		`SELECT id, name, token, group_name, region, os, created_at, updated_at
		 FROM nodes WHERE id = ?`, id,
	).Scan(&n.ID, &n.Name, &n.Token, &n.GroupName, &n.Region, &n.OS, &n.CreatedAt, &n.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return n, ErrNotFound
	}
	return n, err
}

// GetNodeByToken looks up a registered node by its probe authentication token.
func (s *Store) GetNodeByToken(ctx context.Context, token string) (model.Node, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return model.Node{}, ErrNotFound
	}
	var n model.Node
	err := s.db.QueryRowContext(ctx,
		`SELECT id, name, token, group_name, region, os, created_at, updated_at
		 FROM nodes WHERE token = ?`, token,
	).Scan(&n.ID, &n.Name, &n.Token, &n.GroupName, &n.Region, &n.OS, &n.CreatedAt, &n.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return n, ErrNotFound
	}
	return n, err
}

// CreateNode creates a new server probe node and automatically generates a cryptographically secure token.
func (s *Store) CreateNode(ctx context.Context, n model.Node) (model.Node, error) {
	n.Name = strings.TrimSpace(n.Name)
	if n.Name == "" {
		return n, fmt.Errorf("%w: node name is required", ErrInvalid)
	}
	n.GroupName = strings.TrimSpace(n.GroupName)
	if n.GroupName == "" {
		n.GroupName = "Default"
	}
	n.Region = strings.TrimSpace(n.Region)
	n.OS = strings.TrimSpace(n.OS)

	if n.ID == "" {
		n.ID = NewID()
	}
	if n.Token == "" {
		n.Token = NewToken()
	}
	now := time.Now().Unix()
	n.CreatedAt = now
	n.UpdatedAt = now

	_, err := s.db.ExecContext(ctx,
		`INSERT INTO nodes(id, name, token, group_name, region, os, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		n.ID, n.Name, n.Token, n.GroupName, n.Region, n.OS, n.CreatedAt, n.UpdatedAt,
	)
	return n, err
}

// NodePatch supports updating node metadata and optionally rotating its token.
type NodePatch struct {
	Name        *string `json:"name"`
	GroupName   *string `json:"group_name"`
	Region      *string `json:"region"`
	OS          *string `json:"os"`
	RotateToken bool    `json:"rotate_token"`
}

// UpdateNode updates a registered node's metadata or rotates its token.
func (s *Store) UpdateNode(ctx context.Context, id string, patch NodePatch) (model.Node, error) {
	existing, err := s.GetNode(ctx, id)
	if err != nil {
		return existing, err
	}
	if patch.Name != nil {
		name := strings.TrimSpace(*patch.Name)
		if name == "" {
			return existing, fmt.Errorf("%w: name cannot be empty", ErrInvalid)
		}
		existing.Name = name
	}
	if patch.GroupName != nil {
		g := strings.TrimSpace(*patch.GroupName)
		if g == "" {
			g = "Default"
		}
		existing.GroupName = g
	}
	if patch.Region != nil {
		existing.Region = strings.TrimSpace(*patch.Region)
	}
	if patch.OS != nil {
		existing.OS = strings.TrimSpace(*patch.OS)
	}
	if patch.RotateToken {
		existing.Token = NewToken()
	}
	existing.UpdatedAt = time.Now().Unix()

	_, err = s.db.ExecContext(ctx,
		`UPDATE nodes SET name = ?, token = ?, group_name = ?, region = ?, os = ?, updated_at = ? WHERE id = ?`,
		existing.Name, existing.Token, existing.GroupName, existing.Region, existing.OS, existing.UpdatedAt, id,
	)
	return existing, err
}

// DeleteNode deletes a registered node by ID.
func (s *Store) DeleteNode(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM nodes WHERE id = ?`, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}
