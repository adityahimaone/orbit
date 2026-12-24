package httpapi

import (
	"context"
	"testing"
)

func TestAccountChangesNeedFreshLogin(t *testing.T) {
	e := setup(t)
	db := e.s.Sessions.DB
	for _, id := range []string{"a", "b"} {
		if _, err := db.Exec(`INSERT INTO credentials (id, data, label, created_at) VALUES (?, '{}', ?, 1)`, []byte(id), id); err != nil {
			t.Fatal(err)
		}
	}
	tok := e.login(t)
	other := e.login(t)
	if _, err := db.Exec(`UPDATE sessions SET created_at = created_at - 600`); err != nil {
		t.Fatal(err)
	}
	want(t, e.do("DELETE", "/api/account/passkeys/YQ", tok, ""), 403)
	want(t, e.do("POST", "/api/auth/register/start", tok, `{}`), 403)
	if _, err := db.Exec(`UPDATE sessions SET created_at = created_at + 600`); err != nil {
		t.Fatal(err)
	}
	want(t, e.do("DELETE", "/api/account/passkeys/YQ", tok, ""), 200)
	want(t, e.do("GET", "/api/attention", other, ""), 401)            // other sessions end with the passkey
	want(t, e.do("DELETE", "/api/account/passkeys/Yg", tok, ""), 409) // never the last one
	if err := e.s.Audit.Verify(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func TestLockAndRevoke(t *testing.T) {
	e := setup(t)
	tok, other := e.login(t), e.login(t)
	want(t, e.do("POST", "/api/auth/lock", tok, ""), 200)
	want(t, e.do("GET", "/api/account/sessions", tok, ""), 423)
	list, err := e.s.Sessions.List(context.Background(), other)
	if err != nil || len(list) != 2 {
		t.Fatalf("sessions: %v %v", list, err)
	}
	for _, s := range list {
		if !s.Current {
			want(t, e.do("DELETE", "/api/account/sessions/"+s.ID, other, ""), 200)
		}
	}
	want(t, e.do("GET", "/api/account/sessions", tok, ""), 401)
}
