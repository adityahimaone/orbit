package link

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

// issuer is a small stand-in for the sign-in of T3 Code 0.1.
type issuer struct {
	*httptest.Server
	change    func(meta map[string]any)
	iss       string
	challenge string
	scope     string
}

func newIssuer(t *testing.T) *issuer {
	i := &issuer{}
	say := func(w http.ResponseWriter, v any) { _ = json.NewEncoder(w).Encode(v) }
	mux := http.NewServeMux()
	mux.HandleFunc("GET /.well-known/oauth-protected-resource/mcp", func(w http.ResponseWriter, _ *http.Request) {
		say(w, map[string]any{"resource": i.URL + "/mcp", "authorization_servers": []string{i.URL}, "scopes_supported": []string{"orchestration:read", "orchestration:operate"}})
	})
	mux.HandleFunc("GET /.well-known/oauth-authorization-server", func(w http.ResponseWriter, _ *http.Request) {
		m := map[string]any{
			"issuer": i.URL, "authorization_endpoint": i.URL + "/authorize", "token_endpoint": i.URL + "/token", "registration_endpoint": i.URL + "/register",
			"code_challenge_methods_supported": []string{"S256"}, "authorization_response_iss_parameter_supported": true,
		}
		if i.change != nil {
			i.change(m)
		}
		say(w, m)
	})
	mux.HandleFunc("POST /register", func(w http.ResponseWriter, _ *http.Request) { say(w, map[string]string{"client_id": "me"}) })
	mux.HandleFunc("POST /token", func(w http.ResponseWriter, r *http.Request) {
		sum := sha256.Sum256([]byte(r.FormValue("code_verifier")))
		if r.FormValue("code") != "good" || base64.RawURLEncoding.EncodeToString(sum[:]) != i.challenge {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = io.WriteString(w, "secret detail")
			return
		}
		say(w, map[string]any{"access_token": "tok", "token_type": "Bearer", "expires_in": 3600})
	})
	i.Server = httptest.NewServer(mux)
	i.iss = i.URL
	t.Cleanup(i.Close)
	return i
}

// approve does what the browser does: it comes back with an answer.
func (i *issuer) approve(t *testing.T, answer url.Values) func(string) {
	return func(page string) {
		u, _ := url.Parse(page)
		q := u.Query()
		i.challenge, i.scope = q.Get("code_challenge"), q.Get("scope")
		back := q.Get("redirect_uri")
		go func() {
			// Someone else's answer first: it must not end the wait.
			if res, err := http.Get(back + "?code=stolen&state=wrong"); err != nil || res.StatusCode != http.StatusNotFound {
				t.Errorf("an answer with another state got %v %v", res, err)
			}
			answer.Set("state", q.Get("state"))
			answer.Set("iss", i.iss)
			if _, err := http.Get(back + "?" + answer.Encode()); err != nil {
				t.Error(err)
			}
		}()
	}
}

func TestSignIn(t *testing.T) {
	i := newIssuer(t)
	s := Server{Name: "t3code", URL: i.URL + "/mcp", Bearer: "T3_TOKEN", Tools: []string{"*"}}
	token, until, err := SignIn(t.Context(), s, i.approve(t, url.Values{"code": {"good"}}))
	if err != nil || token != "tok" || time.Until(until) < 50*time.Minute || i.scope != "orchestration:read orchestration:operate" {
		t.Fatalf("%q %v %v %q", token, until, err, i.scope)
	}
}

func TestSignInRefuses(t *testing.T) {
	never := func(string) { t.Error("opened a page") }
	for name, change := range map[string]func(map[string]any){
		"another address": func(m map[string]any) { m["token_endpoint"] = "https://evil.example.com/token" },
		"no PKCE":         func(m map[string]any) { m["code_challenge_methods_supported"] = []string{"plain"} },
	} {
		i := newIssuer(t)
		i.change = change
		if _, _, err := SignIn(t.Context(), Server{URL: i.URL + "/mcp", Bearer: "T"}, never); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
	if _, _, err := SignIn(t.Context(), Server{Command: []string{"x"}}, never); err == nil {
		t.Error("a command has no sign-in")
	}

	i := newIssuer(t)
	s := Server{URL: i.URL + "/mcp", Bearer: "T"}
	if _, _, err := SignIn(t.Context(), s, i.approve(t, url.Values{"error": {"access_denied"}})); err == nil {
		t.Error("denied, but signed in")
	}
	if _, _, err := SignIn(t.Context(), s, i.approve(t, url.Values{"code": {"bad"}})); err == nil || strings.Contains(err.Error(), "secret detail") {
		t.Errorf("a bad code: %v", err)
	}
	i.iss = "https://evil.example.com"
	if _, _, err := SignIn(t.Context(), s, i.approve(t, url.Values{"code": {"good"}})); err == nil {
		t.Error("took an answer from another service")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	if _, _, err := SignIn(ctx, s, func(string) {}); err == nil {
		t.Error("waits for ever")
	}
}
