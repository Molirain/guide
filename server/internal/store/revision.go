package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"time"
)

const dataRevisionKey = "__data_revision"

// CurrentRevision returns the monotonically increasing global data version counter.
func (s *Store) CurrentRevision() int64 {
	s.revMu.RLock()
	defer s.revMu.RUnlock()
	return s.rev
}

// SetOnRevisionChange registers a listener invoked whenever persisted user data mutates.
func (s *Store) SetOnRevisionChange(fn func(rev int64, scope string)) {
	s.revMu.Lock()
	s.onRevision = fn
	s.revMu.Unlock()
}

func (s *Store) loadRevision(ctx context.Context) error {
	var raw string
	err := s.db.QueryRowContext(ctx, `SELECT value FROM settings WHERE key = ?`, dataRevisionKey).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		s.revMu.Lock()
		s.rev = 1
		s.revMu.Unlock()
		_, insErr := s.db.ExecContext(ctx,
			`INSERT OR IGNORE INTO settings(key, value, updated_at) VALUES (?, ?, ?)`,
			dataRevisionKey, "1", time.Now().Unix(),
		)
		return insErr
	}
	if err != nil {
		return err
	}
	parsed, parseErr := strconv.ParseInt(raw, 10, 64)
	if parseErr != nil || parsed < 1 {
		parsed = 1
	}
	s.revMu.Lock()
	s.rev = parsed
	s.revMu.Unlock()
	return nil
}

func (s *Store) bumpRevision(ctx context.Context, scope string) int64 {
	s.revMu.Lock()
	s.rev++
	next := s.rev
	cb := s.onRevision
	s.revMu.Unlock()

	persistCtx := ctx
	if persistCtx == nil || persistCtx.Err() != nil {
		persistCtx = context.Background()
	}
	_, _ = s.db.ExecContext(persistCtx,
		`INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
		dataRevisionKey, strconv.FormatInt(next, 10), time.Now().Unix(),
	)

	if cb != nil {
		cb(next, scope)
	}
	return next
}
