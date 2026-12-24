// Package audit keeps an append-only, hash-chained log.
package audit

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

type Log struct{ DB *sql.DB }

func sum(prev string, seq, at int64, actor, action, target string) string {
	b, _ := json.Marshal([]any{prev, seq, at, actor, action, target})
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// Add appends one entry. Callers must not perform the action if it fails.
func (l Log) Add(ctx context.Context, actor, action, target string) error {
	tx, err := l.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var seq int64
	var prev string
	err = tx.QueryRowContext(ctx, `SELECT seq, hash FROM audit ORDER BY seq DESC LIMIT 1`).Scan(&seq, &prev)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	seq++
	at := time.Now().Unix()
	if _, err := tx.ExecContext(ctx, `INSERT INTO audit VALUES (?,?,?,?,?,?,?)`,
		seq, at, actor, action, target, prev, sum(prev, seq, at, actor, action, target)); err != nil {
		return err
	}
	return tx.Commit()
}

// Verify walks the chain and reports the first broken entry. It cannot detect
// removal of the newest rows; that needs an external anchor.
func (l Log) Verify(ctx context.Context) error {
	rows, err := l.DB.QueryContext(ctx, `SELECT seq, at, actor, action, target, prev_hash, hash FROM audit ORDER BY seq`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var want int64
	var prev string
	for rows.Next() {
		var seq, at int64
		var actor, action, target, p, h string
		if err := rows.Scan(&seq, &at, &actor, &action, &target, &p, &h); err != nil {
			return err
		}
		want++
		if seq != want || p != prev || h != sum(p, seq, at, actor, action, target) {
			return fmt.Errorf("audit chain broken at seq %d", want)
		}
		prev = h
	}
	return rows.Err()
}
