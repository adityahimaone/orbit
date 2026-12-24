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
	"strings"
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

func (s Sessions) Create(ctx context.Context, agent ...string) (string, error) {
	t, now := token(), s.now()
	if _, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE expires_at <= ?`, now.Unix()); err != nil {
		return "", err
	}
	ua := strings.Join(agent, " ")
	if len(ua) > 200 {
		ua = ua[:200]
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO sessions (token_hash, created_at, expires_at, last_seen_at, agent) VALUES (?,?,?,?,?)`,
		digest(t), now.Unix(), now.Add(Lifetime).Unix(), now.Unix(), ua)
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

// FreshFor is how long after a passkey login account changes are allowed.
const FreshFor = 5 * time.Minute

// Fresh reports whether the passkey login behind t is recent. A PIN unlock
// does not renew it.
func (s Sessions) Fresh(ctx context.Context, t string) bool {
	var created int64
	err := s.DB.QueryRowContext(ctx, `SELECT created_at FROM sessions WHERE token_hash = ?`, digest(t)).Scan(&created)
	return err == nil && s.now().Unix()-created < int64(FreshFor.Seconds())
}

type Session struct {
	ID      string `json:"id"`
	Agent   string `json:"agent"`
	Created int64  `json:"created_at"`
	Seen    int64  `json:"last_seen_at"`
	Expires int64  `json:"expires_at"`
	Current bool   `json:"current"`
}

// List returns live sessions. The id is a prefix of the token digest.
func (s Sessions) List(ctx context.Context, current string) ([]Session, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT token_hash, agent, created_at, last_seen_at, expires_at FROM sessions WHERE expires_at > ? ORDER BY last_seen_at DESC`, s.now().Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Session{}
	for rows.Next() {
		var v Session
		var h string
		if err := rows.Scan(&h, &v.Agent, &v.Created, &v.Seen, &v.Expires); err != nil {
			return nil, err
		}
		v.ID, v.Current = h[:16], h == digest(current)
		out = append(out, v)
	}
	return out, rows.Err()
}

func (s Sessions) Revoke(ctx context.Context, id string) (bool, error) {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE substr(token_hash, 1, 16) = ?`, id)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

// RevokeOthers ends every session except the current one.
func (s Sessions) RevokeOthers(ctx context.Context, current string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash <> ?`, digest(current))
	return err
}

// Lock makes the session ask for the PIN or a passkey again.
func (s Sessions) Lock(ctx context.Context, t string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE sessions SET last_seen_at = 0 WHERE token_hash = ?`, digest(t))
	return err
}
