package link

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// orbit checks a request the way worker/src/paired-hub.ts does, and answers with `answer`.
func orbit(t *testing.T, key ed25519.PrivateKey, status *int, answer *string) *httptest.Server {
	t.Helper()
	var s *httptest.Server
	s = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		sum := sha256.Sum256(body)
		text := strings.Join([]string{"orbit-hub-1", s.URL, r.Header.Get("Orbit-Time"), r.Header.Get("Orbit-Nonce"), r.Header.Get("Orbit-App"), hex.EncodeToString(sum[:])}, "\n")
		sig, _ := b64.DecodeString(r.Header.Get("Orbit-Signature"))
		if r.URL.Path != "/api/agent/hub" || r.Header.Get("Orbit-Key") != Public(key) || len(r.Header.Get("Orbit-Nonce")) != 22 ||
			r.Header.Get("CF-Access-Client-Id") != "id" || r.Header.Get("Authorization") != "" || !ed25519.Verify(key.Public().(ed25519.PublicKey), []byte(text), sig) {
			t.Errorf("a request that Orbit would refuse: %s %v", r.URL.Path, r.Header)
		}
		w.WriteHeader(*status)
		_, _ = io.WriteString(w, *answer)
	}))
	t.Cleanup(s.Close)
	return s
}

func TestAnAppAsksThroughTheDeskAndKeepsNothing(t *testing.T) {
	_, key, _ := ed25519.GenerateKey(nil)
	status, answer := 200, `{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{\"boards\":[1]}"}]}}`
	s := orbit(t, key, &status, &answer)
	d, ask := newDesk(t, &Client{URL: s.URL + "/", AccessClientID: "id", AccessSecret: "secret", Key: key}, Places{})

	// Larger than what the desktop app may send.
	message := raw(map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": map[string]any{"pad": strings.Repeat("x", 2*deskMax)}})
	code, body, err := AskDesk(d.file, "herdr", message)
	if err != nil || code != 200 || string(body) != answer {
		t.Fatal(code, string(body), err)
	}
	if m := ask("hub", map[string]any{"app": "Not A Name", "message": json.RawMessage("{}")}); m["code"] != "bad_request" {
		t.Fatal(m)
	}
	if _, _, err := AskDesk(d.file+"-gone", "herdr", []byte("{}")); err != ErrNoDesk {
		t.Fatal(err)
	}
}

func TestProofSaysWhatFailed(t *testing.T) {
	_, key, _ := ed25519.GenerateKey(nil)
	status, answer := 200, ""
	s := orbit(t, key, &status, &answer)
	h := Hub{Origin: s.URL, AccessClientID: "id", AccessSecret: "secret", Key: key}
	prove := func() (string, string) {
		text, failed := h.prove(t.Context(), "herdr", "orbit/kanban_boards")
		if failed != nil {
			return text, failed.Code
		}
		return text, ""
	}
	for want, reply := range map[string]string{
		"":               `{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"ok"}]}}`,
		"tool_failed":    `{"jsonrpc":"2.0","id":1,"result":{"isError":true,"content":[{"type":"text","text":"no"}]}}`,
		"tool_blocked":   `{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{\"status\":\"needs_approval\"}"}]}}`,
		"refused":        `{"jsonrpc":"2.0","id":null,"error":{"code":-32001,"message":"no"}}`,
		"access_refused": `<html>sign in</html>`,
	} {
		answer = reply
		if _, code := prove(); code != want {
			t.Errorf("%q: %q", reply, code)
		}
	}
	if _, _, err := h.Post(t.Context(), "herdr", make([]byte, hubMax+1), time.Now()); err == nil {
		t.Error("too large a request went out")
	}
}
