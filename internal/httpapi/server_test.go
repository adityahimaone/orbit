package httpapi

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/adityahimaone/orbit/internal/audit"
	"github.com/adityahimaone/orbit/internal/auth"
	"github.com/adityahimaone/orbit/internal/module"
	"github.com/adityahimaone/orbit/internal/modules/cloudflare"
	"github.com/adityahimaone/orbit/internal/modules/devices"
	"github.com/adityahimaone/orbit/internal/modules/renewal"
	"github.com/adityahimaone/orbit/internal/store"
	"github.com/golang-jwt/jwt/v5"
)

const origin = "https://orbit.test"

type env struct {
	s   *Server
	h   http.Handler
	now time.Time
}

func setup(t *testing.T) *env {
	t.Helper()
	db, err := store.Open(filepath.Join(t.TempDir(), "o.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	e := &env{now: time.Now()}
	reg := &module.Registry{DB: db}
	reg.Register(devices.New(devices.Options{Demo: true, Important: []string{"tokyo"}}, reg))
	pk, err := auth.NewPasskeys(db, "orbit.test", origin)
	if err != nil {
		t.Fatal(err)
	}
	e.s = &Server{Origin: origin, Secure: true, Sessions: auth.Sessions{DB: db, Now: func() time.Time { return e.now }},
		Pin: auth.Pin{DB: db, Pepper: []byte(strings.Repeat("p", 32))}, Passkeys: pk, Audit: audit.Log{DB: db},
		Registry: reg, Static: fstest.MapFS{"index.html": {Data: []byte("ok")}}, Hub: NewHub()}
	e.h = e.s.Handler()
	return e
}

func (e *env) do(method, path, token, body string, hdr ...string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Origin", origin)
	if token != "" {
		r.AddCookie(&http.Cookie{Name: "__Host-orbit", Value: token})
	}
	for i := 0; i+1 < len(hdr); i += 2 {
		r.Header.Set(hdr[i], hdr[i+1])
	}
	w := httptest.NewRecorder()
	e.h.ServeHTTP(w, r)
	return w
}

func (e *env) login(t *testing.T) string {
	t.Helper()
	tok, err := e.s.Sessions.Create(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return tok
}

func want(t *testing.T, w *httptest.ResponseRecorder, code int) {
	t.Helper()
	if w.Code != code {
		t.Fatalf("status %d, want %d: %s", w.Code, code, w.Body)
	}
}

func TestDataNeedsSession(t *testing.T) {
	e := setup(t)
	for _, p := range []string{"/api/attention", "/api/modules", "/api/events", "/api/m/devices/list"} {
		want(t, e.do("GET", p, "", ""), 401)
		want(t, e.do("GET", p, "forged", ""), 401)
	}
	want(t, e.do("POST", "/api/auth/register/start", "", `{"code":"nope"}`), 401)
	want(t, e.do("POST", "/api/auth/pin", "", `{"pin":"123456"}`), 401)
}

func TestWriteNeedsSameOrigin(t *testing.T) {
	e := setup(t)
	tok := e.login(t)
	want(t, e.do("PUT", "/api/modules/devices", tok, `{"enabled":false}`, "Origin", "https://evil.test"), 403)
	want(t, e.do("PUT", "/api/modules/devices", tok, `{"enabled":false}`, "Origin", ""), 403)
}

func TestKillSwitch(t *testing.T) {
	e := setup(t)
	tok := e.login(t)
	m := e.s.Registry.Modules()[0]
	for _, p := range m.Pollers() {
		if err := e.s.Registry.Poll(context.Background(), m, p); err != nil {
			t.Fatal(err)
		}
	}
	w := e.do("GET", "/api/attention", tok, "")
	want(t, w, 200)
	if !strings.Contains(w.Body.String(), "devices:node:tokyo") {
		t.Fatal("missing node item", w.Body)
	}
	want(t, e.do("PUT", "/api/modules/devices", tok, `{"enabled":false}`), 200)
	want(t, e.do("GET", "/api/m/devices/list", tok, ""), 403)
	if got := e.do("GET", "/api/attention", tok, "").Body.String(); strings.TrimSpace(got) != "[]" {
		t.Fatal("disabled module still shows items", got)
	}
}

func TestFailedPollNeverLooksLive(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	m := e.s.Registry.Modules()[0]
	p := module.Poller{Source: "x", Timeout: time.Second, StaleAfter: time.Minute}
	old := time.Now().Add(-time.Hour)
	p.Fetch = func(context.Context) (any, time.Time, error) { return []devices.Node{}, old, nil }
	e.s.Registry.Poll(ctx, m, p)
	p.Fetch = func(context.Context) (any, time.Time, error) { return nil, time.Time{}, context.DeadlineExceeded }
	e.s.Registry.Poll(ctx, m, p)
	s, err := e.s.Registry.Get(ctx, p)
	if err != nil || s.State != "stale" || s.OkAt != old.Unix() || s.Error == "" {
		t.Fatalf("got %+v %v", s, err)
	}
}

func TestIdleLockAndPin(t *testing.T) {
	e := setup(t)
	tok := e.login(t)
	want(t, e.do("POST", "/api/auth/pin", tok, `{"pin":"482913"}`), 200)
	want(t, e.do("POST", "/api/auth/unlock", tok, `{"pin":"482913"}`), 401) // not locked
	e.now = e.now.Add(16 * time.Minute)
	want(t, e.do("GET", "/api/attention", tok, ""), 423)
	want(t, e.do("POST", "/api/auth/ping", tok, ""), 423)
	want(t, e.do("POST", "/api/auth/unlock", "", `{"pin":"482913"}`), 401) // PIN alone never creates a session
	want(t, e.do("POST", "/api/auth/unlock", tok, `{"pin":"000000"}`), 403)
	want(t, e.do("POST", "/api/auth/unlock", tok, `{"pin":"482913"}`), 200)
	want(t, e.do("GET", "/api/attention", tok, ""), 200)
}

func TestFivePinFailuresEndSession(t *testing.T) {
	e := setup(t)
	tok := e.login(t)
	want(t, e.do("POST", "/api/auth/pin", tok, `{"pin":"482913"}`), 200)
	e.now = e.now.Add(16 * time.Minute)
	for range 4 {
		want(t, e.do("POST", "/api/auth/unlock", tok, `{"pin":"000000"}`), 403)
	}
	want(t, e.do("POST", "/api/auth/unlock", tok, `{"pin":"000000"}`), 401)
	want(t, e.do("GET", "/api/attention", tok, ""), 401)
}

func TestLogoutAndExpiry(t *testing.T) {
	e := setup(t)
	a, b := e.login(t), e.login(t)
	want(t, e.do("POST", "/api/auth/logout", a, ""), 200)
	want(t, e.do("GET", "/api/attention", a, ""), 401)
	e.now = e.now.Add(auth.Lifetime)
	want(t, e.do("GET", "/api/attention", b, ""), 401)
}

func TestAuditChain(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	for _, a := range []string{"one", "two", "three"} {
		if err := e.s.Audit.Add(ctx, "owner", a, ""); err != nil {
			t.Fatal(err)
		}
	}
	db := e.s.Audit.DB
	if _, err := db.Exec(`UPDATE audit SET action='x' WHERE seq=2`); err == nil {
		t.Fatal("update allowed")
	}
	if _, err := db.Exec(`DELETE FROM audit WHERE seq=2`); err == nil {
		t.Fatal("delete allowed")
	}
	db.Exec(`DROP TRIGGER audit_no_update`)
	db.Exec(`UPDATE audit SET action='x' WHERE seq=2`)
	if err := e.s.Audit.Verify(ctx); err == nil {
		t.Fatal("tampering not detected")
	}
}

func TestAccessJWT(t *testing.T) {
	key, _ := rsa.GenerateKey(rand.Reader, 2048)
	other, _ := rsa.GenerateKey(rand.Reader, 2048)
	var team string
	certs := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		b64 := base64.RawURLEncoding.EncodeToString
		json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{{"kid": "k1", "kty": "RSA", "n": b64(key.N.Bytes()), "e": b64(big.NewInt(int64(key.E)).Bytes())}}})
	}))
	defer certs.Close()
	team = certs.URL
	sign := func(k *rsa.PrivateKey, aud, iss string, exp time.Duration) string {
		tk := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{"aud": []string{aud}, "iss": iss, "exp": time.Now().Add(exp).Unix()})
		tk.Header["kid"] = "k1"
		s, _ := tk.SignedString(k)
		return s
	}
	e := setup(t)
	e.s.Access = AccessCheck{&auth.Access{TeamDomain: team, Aud: "aud"}}
	e.h = e.s.Handler()
	want(t, e.do("GET", "/api/auth/state", "", ""), 403)
	want(t, e.do("GET", "/", "", ""), 403)
	for name, tok := range map[string]string{
		"wrong key": sign(other, "aud", team, time.Hour), "wrong aud": sign(key, "no", team, time.Hour),
		"wrong iss": sign(key, "aud", "https://evil", time.Hour), "expired": sign(key, "aud", team, -time.Hour), "garbage": "a.b.c",
	} {
		if w := e.do("GET", "/api/auth/state", "", "", "Cf-Access-Jwt-Assertion", tok); w.Code != 403 {
			t.Fatal(name, w.Code)
		}
	}
	want(t, e.do("GET", "/api/auth/state", "", "", "Cf-Access-Jwt-Assertion", sign(key, "aud", team, time.Hour)), 200)
}

func TestModuleWritesAreGuardedAndAudited(t *testing.T) {
	e := setup(t)
	db := e.s.Sessions.DB
	e.s.Registry.Register(&renewal.Module{DB: db})
	e.s.Registry.Register(cloudflare.New(cloudflare.Options{}, e.s.Registry)) // read only
	e.h = e.s.Handler()
	body := `{"name":"Domain","due":"2020-01-31","cycle":"monthly"}`
	want(t, e.do("POST", "/api/m/renewal/items", "", body), 401)
	tok := e.login(t)
	want(t, e.do("POST", "/api/m/renewal/items", tok, body, "Origin", "https://evil.test"), 403)
	want(t, e.do("POST", "/api/m/cloudflare/list", tok, "{}"), 405)
	want(t, e.do("POST", "/api/m/renewal/items", tok, body), 200)
	if got := e.do("GET", "/api/attention", tok, "").Body.String(); !strings.Contains(got, "Domain lewat") {
		t.Fatal("no overdue item:", got)
	}
	var n int
	db.QueryRow(`SELECT COUNT(*) FROM audit WHERE action = 'module.write'`).Scan(&n)
	if n != 1 {
		t.Fatal("audit entries", n)
	}
	want(t, e.do("PUT", "/api/modules/renewal", tok, `{"enabled":false}`), 200)
	want(t, e.do("POST", "/api/m/renewal/items", tok, body), 403)
}
