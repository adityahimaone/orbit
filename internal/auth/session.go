// Package auth handles Cloudflare Access, passkeys, sessions and the PIN.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"time"
)

const (
	Lifetime  = 12 * time.Hour
	IdleLimit = 15 * time.Minute
)

var (
	ErrNoSession = errors.New("no session")
	ErrLocked    = errors.New("session locked")
)

type Sessions struct {
	DB  *sql.DB
	Now func() time.Time
}

func (s Sessions) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func token() string {
	b := make([]byte, 32)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func digest(v string) string {
	h := sha256.Sum256([]byte(v))
	return hex.EncodeToString(h[:])
}

func (s Sessions) Create(ctx context.Context) (string, error) {
	t, now := token(), s.now()
	if _, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE expires_at <= ?`, now.Unix()); err != nil {
		return "", err
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO sessions VALUES (?,?,?,?)`, digest(t), now.Unix(), now.Add(Lifetime).Unix(), now.Unix())
	return t, err
}

// Check returns nil for a usable session, ErrLocked after IdleLimit without
// activity. touch marks user activity; background reads must pass false.
func (s Sessions) Check(ctx context.Context, t string, touch bool) error {
	var expires, seen int64
	err := s.DB.QueryRowContext(ctx, `SELECT expires_at, last_seen_at FROM sessions WHERE token_hash = ?`, digest(t)).Scan(&expires, &seen)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNoSession
	}
	if err != nil {
		return err
	}
	now := s.now().Unix()
	if now >= expires {
		return ErrNoSession
	}
	if now-seen >= int64(IdleLimit.Seconds()) {
		return ErrLocked
	}
	if touch {
		_, err = s.DB.ExecContext(ctx, `UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?`, now, digest(t))
	}
	return err
}

// Unlock refreshes a locked session after the PIN was verified.
func (s Sessions) Unlock(ctx context.Context, t string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?`, s.now().Unix(), digest(t))
	return err
}

func (s Sessions) Delete(ctx context.Context, t string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash = ?`, digest(t))
	return err
}
