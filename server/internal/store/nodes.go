package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"focusguide/server/internal/model"
)

const nodeGroupOrderKey = "node_group_order"

// ListNodes returns all registered monitoring nodes ordered by sort_order, created_at.
func (s *Store) ListNodes(ctx context.Context) ([]model.Node, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT id, name, token, group_name, region, os, sort_order, created_at, updated_at
		 FROM nodes
		 ORDER BY sort_order ASC, created_at ASC`,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	items := make([]model.Node, 0)
	for rows.Next() {
		var n model.Node
		if err := rows.Scan(&n.ID, &n.Name, &n.Token, &n.GroupName, &n.Region, &n.OS, &n.SortOrder, &n.CreatedAt, &n.UpdatedAt); err != nil {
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
		`SELECT id, name, token, group_name, region, os, sort_order, created_at, updated_at
		 FROM nodes WHERE id = ?`, id,
	).Scan(&n.ID, &n.Name, &n.Token, &n.GroupName, &n.Region, &n.OS, &n.SortOrder, &n.CreatedAt, &n.UpdatedAt)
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
		`SELECT id, name, token, group_name, region, os, sort_order, created_at, updated_at
		 FROM nodes WHERE token = ?`, token,
	).Scan(&n.ID, &n.Name, &n.Token, &n.GroupName, &n.Region, &n.OS, &n.SortOrder, &n.CreatedAt, &n.UpdatedAt)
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
	if n.SortOrder == 0 {
		var maxOrder sql.NullInt64
		if err := s.db.QueryRowContext(ctx, `SELECT MAX(sort_order) FROM nodes`).Scan(&maxOrder); err == nil && maxOrder.Valid {
			n.SortOrder = int(maxOrder.Int64) + 1
		}
	}
	now := time.Now().Unix()
	n.CreatedAt = now
	n.UpdatedAt = now

	_, err := s.db.ExecContext(ctx,
		`INSERT INTO nodes(id, name, token, group_name, region, os, sort_order, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		n.ID, n.Name, n.Token, n.GroupName, n.Region, n.OS, n.SortOrder, n.CreatedAt, n.UpdatedAt,
	)
	return n, err
}

// NodePatch supports updating node metadata and optionally rotating its token.
type NodePatch struct {
	Name        *string `json:"name"`
	GroupName   *string `json:"group_name"`
	Region      *string `json:"region"`
	OS          *string `json:"os"`
	SortOrder   *int    `json:"sort_order"`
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
	if patch.SortOrder != nil {
		existing.SortOrder = *patch.SortOrder
	}
	if patch.RotateToken {
		existing.Token = NewToken()
	}
	existing.UpdatedAt = time.Now().Unix()

	_, err = s.db.ExecContext(ctx,
		`UPDATE nodes SET name = ?, token = ?, group_name = ?, region = ?, os = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
		existing.Name, existing.Token, existing.GroupName, existing.Region, existing.OS, existing.SortOrder, existing.UpdatedAt, id,
	)
	return existing, err
}

// ReorderNodes atomically updates node sort_order (and optionally group_name) for a batch of nodes.
func (s *Store) ReorderNodes(ctx context.Context, items []model.NodeReorderItem) error {
	if len(items) == 0 {
		return nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	now := time.Now().Unix()
	for _, item := range items {
		id := strings.TrimSpace(item.ID)
		if id == "" {
			continue
		}
		group := strings.TrimSpace(item.GroupName)
		if group != "" {
			if _, err := tx.ExecContext(ctx,
				`UPDATE nodes SET group_name = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
				group, item.SortOrder, now, id,
			); err != nil {
				return err
			}
		} else {
			if _, err := tx.ExecContext(ctx,
				`UPDATE nodes SET sort_order = ?, updated_at = ? WHERE id = ?`,
				item.SortOrder, now, id,
			); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

// GetNodeGroupOrder returns the persisted custom display ordering for server groups.
func (s *Store) GetNodeGroupOrder(ctx context.Context) ([]string, error) {
	var raw string
	err := s.db.QueryRowContext(ctx, `SELECT value FROM settings WHERE key = ?`, nodeGroupOrderKey).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return []string{}, nil
	}
	if err != nil {
		return nil, err
	}
	var order []string
	if err := json.Unmarshal([]byte(raw), &order); err != nil {
		return []string{}, nil
	}
	return sanitizeGroupOrder(order), nil
}

// SaveNodeGroupOrder persists the custom display order for server groups.
func (s *Store) SaveNodeGroupOrder(ctx context.Context, order []string) ([]string, error) {
	clean := sanitizeGroupOrder(order)
	raw, err := json.Marshal(clean)
	if err != nil {
		return clean, err
	}
	now := time.Now().Unix()
	_, err = s.db.ExecContext(ctx,
		`INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
		nodeGroupOrderKey, string(raw), now,
	)
	return clean, err
}

func sanitizeGroupOrder(order []string) []string {
	seen := make(map[string]struct{}, len(order))
	out := make([]string, 0, len(order))
	for _, g := range order {
		t := strings.TrimSpace(g)
		if t == "" {
			continue
		}
		if _, dup := seen[t]; dup {
			continue
		}
		seen[t] = struct{}{}
		out = append(out, t)
	}
	return out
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
