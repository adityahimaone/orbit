package auth

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"errors"
	"time"

	"golang.org/x/crypto/argon2"
)

const MaxPinTries = 5

var (
	ErrNoPin     = errors.New("no PIN set")
	ErrWrongPin  = errors.New("wrong PIN")
	ErrPinTooBad = errors.New("too many wrong PINs")
	ErrShortPin  = errors.New("PIN must be 6 to 64 characters")
)

// Pin unlocks an existing session. It never creates one.
type Pin struct {
	DB     *sql.DB
	Pepper []byte
}

// The pepper lives outside the database, so a stolen copy of SQLite is not
// enough to brute-force a short PIN.
func (p Pin) hash(pin string, salt []byte) []byte {
	m := hmac.New(sha256.New, p.Pepper)
	m.Write([]byte(pin))
	return argon2.IDKey(m.Sum(nil), salt, 2, 19*1024, 1, 32)
}

func (p Pin) Set(ctx context.Context, pin string) error {
	if len(pin) < 6 || len(pin) > 64 {
		return ErrShortPin
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	_, err := p.DB.ExecContext(ctx, `INSERT INTO pin (id, hash, salt, failed_count, changed_at) VALUES (1,?,?,0,?)
		ON CONFLICT(id) DO UPDATE SET hash=excluded.hash, salt=excluded.salt, failed_count=0, changed_at=excluded.changed_at`,
		p.hash(pin, salt), salt, time.Now().Unix())
	return err
}

// Verify counts the attempt before checking it, so parallel guesses cannot
// exceed MaxPinTries.
func (p Pin) Verify(ctx context.Context, pin string) error {
	var hash, salt []byte
	var tries int
	err := p.DB.QueryRowContext(ctx, `UPDATE pin SET failed_count = failed_count + 1 WHERE id = 1 RETURNING hash, salt, failed_count`).Scan(&hash, &salt, &tries)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNoPin
	}
	if err != nil {
		return err
	}
	if tries > MaxPinTries {
		return ErrPinTooBad
	}
	if len(pin) > 64 || subtle.ConstantTimeCompare(hash, p.hash(pin, salt)) != 1 {
		if tries == MaxPinTries {
			return ErrPinTooBad
		}
		return ErrWrongPin
	}
	_, err = p.DB.ExecContext(ctx, `UPDATE pin SET failed_count = 0 WHERE id = 1`)
	return err
}

// Reset removes the PIN; used after too many failures (log in again with a passkey).
func (p Pin) Reset(ctx context.Context) error {
	_, err := p.DB.ExecContext(ctx, `DELETE FROM pin`)
	return err
}
