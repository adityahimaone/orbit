package auth

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
)

var ErrBadCeremony = errors.New("passkey ceremony expired or unknown")

// Passkeys runs WebAuthn ceremonies for the single owner of this instance.
type Passkeys struct {
	DB *sql.DB
	W  *webauthn.WebAuthn

	mu      sync.Mutex
	pending map[string]pending
}

type pending struct {
	data     webauthn.SessionData
	register bool
	code     string
}

func NewPasskeys(db *sql.DB, rpID, origin string) (*Passkeys, error) {
	w, err := webauthn.New(&webauthn.Config{
		RPID: rpID, RPDisplayName: "Orbit", RPOrigins: []string{origin},
		AuthenticatorSelection: protocol.AuthenticatorSelection{
			ResidentKey:      protocol.ResidentKeyRequirementPreferred,
			UserVerification: protocol.VerificationRequired,
		},
	})
	return &Passkeys{DB: db, W: w, pending: map[string]pending{}}, err
}

type owner struct{ creds []webauthn.Credential }

func (owner) WebAuthnID() []byte                           { return []byte("orbit-owner") }
func (owner) WebAuthnName() string                         { return "owner" }
func (owner) WebAuthnDisplayName() string                  { return "Orbit owner" }
func (o owner) WebAuthnCredentials() []webauthn.Credential { return o.creds }

func (p *Passkeys) user(ctx context.Context) (owner, error) {
	var o owner
	rows, err := p.DB.QueryContext(ctx, `SELECT data FROM credentials`)
	if err != nil {
		return o, err
	}
	defer rows.Close()
	for rows.Next() {
		var b []byte
		var c webauthn.Credential
		if err := rows.Scan(&b); err != nil {
			return o, err
		}
		if err := json.Unmarshal(b, &c); err != nil {
			return o, err
		}
		o.creds = append(o.creds, c)
	}
	return o, rows.Err()
}

func (p *Passkeys) keep(v pending) string {
	p.mu.Lock()
	defer p.mu.Unlock()
	for id, old := range p.pending {
		if time.Now().After(old.data.Expires) {
			delete(p.pending, id)
		}
	}
	if len(p.pending) >= 100 {
		clear(p.pending)
	}
	if v.data.Expires.IsZero() {
		v.data.Expires = time.Now().Add(5 * time.Minute)
	}
	id := token()
	p.pending[id] = v
	return id
}

func (p *Passkeys) take(id string, register bool) (pending, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	v, ok := p.pending[id]
	delete(p.pending, id)
	if !ok || v.register != register || time.Now().After(v.data.Expires) {
		return v, ErrBadCeremony
	}
	return v, nil
}

// NewBootstrapCode makes a one-time code (10 minutes) for registering the
// first passkey. It is printed by the CLI on the server and never stored plain.
func NewBootstrapCode(ctx context.Context, db *sql.DB) (string, error) {
	code := token()
	if _, err := db.ExecContext(ctx, `DELETE FROM bootstrap`); err != nil {
		return "", err
	}
	_, err := db.ExecContext(ctx, `INSERT INTO bootstrap VALUES (?,?)`, digest(code), time.Now().Add(10*time.Minute).Unix())
	return code, err
}

func (p *Passkeys) CodeValid(ctx context.Context, code string) bool {
	var n int
	err := p.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM bootstrap WHERE code_hash = ? AND expires_at > ?`, digest(code), time.Now().Unix()).Scan(&n)
	return err == nil && n == 1
}

// BeginRegister must only be called for a live session or a valid code.
func (p *Passkeys) BeginRegister(ctx context.Context, code string) (any, string, error) {
	u, err := p.user(ctx)
	if err != nil {
		return nil, "", err
	}
	exclude := webauthn.Credentials(u.creds).CredentialDescriptors()
	opts, data, err := p.W.BeginRegistration(u, webauthn.WithExclusions(exclude))
	if err != nil {
		return nil, "", err
	}
	return opts, p.keep(pending{data: *data, register: true, code: code}), nil
}

func (p *Passkeys) FinishRegister(ctx context.Context, id, label string, r *http.Request) error {
	v, err := p.take(id, true)
	if err != nil {
		return err
	}
	u, err := p.user(ctx)
	if err != nil {
		return err
	}
	cred, err := p.W.FinishRegistration(u, v.data, r)
	if err != nil {
		return err
	}
	if v.code != "" {
		res, err := p.DB.ExecContext(ctx, `DELETE FROM bootstrap WHERE code_hash = ? AND expires_at > ?`, digest(v.code), time.Now().Unix())
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrBadCeremony
		}
	}
	b, err := json.Marshal(cred)
	if err != nil {
		return err
	}
	_, err = p.DB.ExecContext(ctx, `INSERT INTO credentials (id, data, label, created_at) VALUES (?,?,?,?)`, cred.ID, b, label, time.Now().Unix())
	return err
}

func (p *Passkeys) BeginLogin(ctx context.Context) (any, string, error) {
	u, err := p.user(ctx)
	if err != nil {
		return nil, "", err
	}
	opts, data, err := p.W.BeginLogin(u, webauthn.WithUserVerification(protocol.VerificationRequired))
	if err != nil {
		return nil, "", err
	}
	return opts, p.keep(pending{data: *data}), nil
}

func (p *Passkeys) FinishLogin(ctx context.Context, id string, r *http.Request) error {
	v, err := p.take(id, false)
	if err != nil {
		return err
	}
	u, err := p.user(ctx)
	if err != nil {
		return err
	}
	cred, err := p.W.FinishLogin(u, v.data, r)
	if err != nil {
		return err
	}
	if cred.Authenticator.CloneWarning {
		return errors.New("authenticator sign count went backwards")
	}
	b, err := json.Marshal(cred)
	if err != nil {
		return err
	}
	_, err = p.DB.ExecContext(ctx, `UPDATE credentials SET data = ?, used_at = ? WHERE id = ?`, b, time.Now().Unix(), cred.ID)
	return err
}

type Passkey struct {
	ID      string `json:"id"` // base64url credential id
	Label   string `json:"label"`
	Created int64  `json:"created_at"`
	Used    int64  `json:"used_at"` // 0 means not used to log in yet
}

var (
	ErrLastPasskey = errors.New("the last passkey can not be removed")
	ErrNoPasskey   = errors.New("unknown passkey")
)

func (p *Passkeys) List(ctx context.Context) ([]Passkey, error) {
	rows, err := p.DB.QueryContext(ctx, `SELECT id, label, created_at, used_at FROM credentials ORDER BY created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Passkey{}
	for rows.Next() {
		var k Passkey
		var id []byte
		if err := rows.Scan(&id, &k.Label, &k.Created, &k.Used); err != nil {
			return nil, err
		}
		k.ID = base64.RawURLEncoding.EncodeToString(id)
		out = append(out, k)
	}
	return out, rows.Err()
}

func (p *Passkeys) Rename(ctx context.Context, id, label string) error {
	raw, err := base64.RawURLEncoding.DecodeString(id)
	if err != nil {
		return ErrNoPasskey
	}
	res, err := p.DB.ExecContext(ctx, `UPDATE credentials SET label = ? WHERE id = ?`, label, raw)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return ErrNoPasskey
	}
	return nil
}

// Delete removes a passkey, never the last one: that would lock the owner out.
func (p *Passkeys) Delete(ctx context.Context, id string) error {
	raw, err := base64.RawURLEncoding.DecodeString(id)
	if err != nil {
		return ErrNoPasskey
	}
	res, err := p.DB.ExecContext(ctx, `DELETE FROM credentials WHERE id = ? AND (SELECT COUNT(*) FROM credentials) > 1`, raw)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 1 {
		return nil
	}
	var found int
	if err := p.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM credentials WHERE id = ?`, raw).Scan(&found); err != nil {
		return err
	}
	if found == 1 {
		return ErrLastPasskey
	}
	return ErrNoPasskey
}
