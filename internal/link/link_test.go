package link

import (
	"bufio"
	"context"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// The test binary doubles as an MCP server on standard input and output.
func TestMain(m *testing.M) {
	if os.Getenv("FAKE_MCP") == "1" {
		fakeServer()
		return
	}
	os.Exit(m.Run())
}

func fakeServer() {
	fmt.Println("a banner that is not JSON")
	in := bufio.NewScanner(os.Stdin)
	ready := false
	for in.Scan() {
		var m message
		_ = json.Unmarshal(in.Bytes(), &m)
		reply := func(v any) { fmt.Printf(`{"jsonrpc":"2.0","id":%s,"result":%s}`+"\n", m.ID, raw(v)) }
		switch m.Method {
		case "initialize":
			// Asks its client something first, as real servers may.
			fmt.Println(`{"jsonrpc":"2.0","id":"q","method":"roots/list"}`)
			reply(map[string]any{"protocolVersion": protocol, "capabilities": map[string]any{}})
		case "notifications/initialized":
			ready = true
		case "tools/list":
			reply(map[string]any{"tools": []map[string]string{{"name": "search_notes"}, {"name": "write_note"}}, "nextCursor": "2"})
		case "tools/call":
			var c struct {
				Name      string
				Arguments map[string]string
			}
			_ = json.Unmarshal(m.Params, &c)
			switch c.Arguments["do"] {
			case "die":
				os.Exit(1)
			case "hang":
			case "big":
				reply(map[string]string{"text": strings.Repeat("x", maxMessage)})
			case "refuse":
				fmt.Printf(`{"jsonrpc":"2.0","id":%s,"error":{"code":-32602,"message":"no such note"}}`+"\n", m.ID)
			default:
				reply(map[string]any{"env": os.Environ(), "ready": ready, "pid": os.Getpid()})
			}
		}
	}
}

func fake(t *testing.T) Server {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	return Server{Name: "notes", Command: []string{exe}, Env: map[string]string{"FAKE_MCP": "1"}, Secrets: []string{"NOTES_KEY"}, Tools: []string{"search_*"}}
}

func newPool(t *testing.T, s Server) *Pool {
	p := NewPool([]Server{s}, nil)
	t.Cleanup(p.Close)
	return p
}

func use(p *Pool, s Server, tool, do string, limit time.Duration) (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(context.Background(), limit)
	defer cancel()
	return p.Do(ctx, s.Name, s.Hash(), "tools/call", raw(map[string]any{"name": tool, "arguments": map[string]string{"do": do}}))
}

func code(err error) string {
	var e *Error
	if errors.As(err, &e) {
		return e.Code
	}
	return fmt.Sprint(err)
}

func TestCommandGetsOnlyListedVariables(t *testing.T) {
	t.Setenv("NOTES_KEY", "k1")
	t.Setenv("CF_ACCESS_CLIENT_SECRET", "must-not-leak")
	s := fake(t)
	b, err := use(newPool(t, s), s, "search_notes", "", 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), "NOTES_KEY=k1") || strings.Contains(string(b), "must-not-leak") || !strings.Contains(string(b), `"ready":true`) {
		t.Fatal(string(b))
	}
}

func TestTheComputerDecidesWhatIsShared(t *testing.T) {
	s := fake(t)
	p := newPool(t, s)
	b, err := p.Do(t.Context(), "notes", s.Hash(), "tools/list", nil)
	if err != nil || string(b) != `{"tools":[{"name":"search_notes"}],"nextCursor":"2"}` {
		t.Fatal(string(b), err)
	}
	for name, c := range map[string]struct{ server, hash, method, params, want string }{
		"tool that stays here": {"notes", s.Hash(), "tools/call", `{"name":"write_note"}`, "not_shared"},
		"no tool name":         {"notes", s.Hash(), "tools/call", `{}`, "not_shared"},
		"unknown server":       {"shell", s.Hash(), "tools/list", `{}`, "not_shared"},
		"other method":         {"notes", s.Hash(), "resources/read", `{}`, "not_shared"},
		"older definition":     {"notes", "0123456789abcdef", "tools/list", `{}`, "server_changed"},
	} {
		if _, err := p.Do(t.Context(), c.server, c.hash, c.method, json.RawMessage(c.params)); code(err) != c.want {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestFailuresAreCodesAndTheServerComesBack(t *testing.T) {
	s := fake(t)
	p := newPool(t, s)
	for _, c := range []struct {
		do, want string
		limit    time.Duration
	}{{"die", "server_failed", 5 * time.Second}, {"hang", "no_answer", 300 * time.Millisecond}, {"big", "too_large", 5 * time.Second}} {
		if _, err := use(p, s, "search_notes", c.do, c.limit); code(err) != c.want {
			t.Errorf("%s: got %v", c.do, err)
		}
		if _, err := use(p, s, "search_notes", "", 5*time.Second); err != nil {
			t.Errorf("after %s: %v", c.do, err)
		}
	}
	_, err := use(p, s, "search_notes", "refuse", 5*time.Second)
	if code(err) != "refused" || !strings.Contains(err.Error(), "no such note") {
		t.Error(err)
	}
	s.Command = []string{"/does/not/exist"}
	if _, err := use(newPool(t, s), s, "search_notes", "", time.Second); code(err) != "server_failed" {
		t.Error(err)
	}
}

func TestIdleServersEnd(t *testing.T) {
	s := fake(t)
	p := newPool(t, s)
	if _, err := use(p, s, "search_notes", "", 5*time.Second); err != nil {
		t.Fatal(err)
	}
	c := p.running["notes"].s.(*child)
	p.Tidy(time.Now().Add(time.Minute))
	if p.running["notes"].s == nil {
		t.Fatal("ended too early")
	}
	p.Tidy(time.Now().Add(idleLimit + time.Minute))
	select {
	case <-c.done:
	case <-time.After(5 * time.Second):
		t.Fatal("still running")
	}
}

func TestSocketServer(t *testing.T) {
	t.Setenv("NOTES_TOKEN", "tok")
	// A path in the test's own folder can be too long for a socket.
	dir, err := os.MkdirTemp("", "link")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	sock := filepath.Join(dir, "s")
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	inits, status := 0, 0
	var mu sync.Mutex
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.Header.Get("Authorization") != "Bearer tok" {
			w.WriteHeader(401)
			return
		}
		var m message
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &m)
		switch {
		case m.Method == "initialize":
			inits++
			w.Header().Set("Mcp-Session-Id", fmt.Sprint("s", inits))
			fmt.Fprintf(w, `{"jsonrpc":"2.0","id":%s,"result":{"protocolVersion":"2025-03-26"}}`, m.ID)
		case m.Method == "notifications/initialized":
			w.WriteHeader(202)
		case status != 0:
			w.WriteHeader(status)
			status = 0
		case r.Header.Get("Mcp-Session-Id") != fmt.Sprint("s", inits) || r.Header.Get("MCP-Protocol-Version") != "2025-03-26":
			w.WriteHeader(400)
		default:
			w.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprintf(w, "data: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/message\"}\r\n\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":%s,\ndata: \"result\":{\"ok\":true}}\n\n", m.ID)
		}
	})}
	go srv.Serve(l)
	t.Cleanup(func() { srv.Close() })
	s := Server{Name: "notes", Socket: sock, Bearer: "NOTES_TOKEN", Tools: []string{"*"}}
	p := newPool(t, s)
	if b, err := use(p, s, "x", "", 5*time.Second); err != nil || string(b) != `{"ok":true}` {
		t.Fatal(string(b), err)
	}
	answerNext := func(n int) { mu.Lock(); status = n; mu.Unlock() }
	answerNext(404) // the server forgot the session
	if _, err := use(p, s, "x", "", 5*time.Second); err != nil || inits != 2 {
		t.Fatal(err, inits)
	}
	answerNext(302)
	if _, err := use(p, s, "x", "", 5*time.Second); code(err) != "server_failed" {
		t.Fatal(err)
	}
	t.Setenv("NOTES_TOKEN", "wrong")
	if _, err := use(newPool(t, s), s, "x", "", 5*time.Second); code(err) != "unauthorized" {
		t.Fatal(err)
	}
}

func TestLoad(t *testing.T) {
	file := filepath.Join(t.TempDir(), "link.json")
	load := func(entry string) error {
		if err := os.WriteFile(file, []byte(`{"servers":[`+entry+`]}`), 0o600); err != nil {
			t.Fatal(err)
		}
		_, err := Load(file)
		return err
	}
	for _, ok := range []string{
		`{"name":"a","command":["/usr/bin/x"],"secrets":["KEY"],"tools":["*"]}`,
		`{"name":"a","command":["npx","-y","@scope/server@1.2.0"],"tools":["get_*"]}`,
		`{"name":"a","command":["uvx","server==1.2.0"],"tools":["*"]}`,
		`{"name":"a","url":"http://127.0.0.1:8787/mcp","bearer":"KEY","tools":["*"]}`,
		`{"name":"a","url":"http://100.100.1.2:8787/mcp","tools":["*"]}`,
		`{"name":"a","socket":"/run/a.sock","tools":["*"]}`,
	} {
		if err := load(ok); err != nil {
			t.Errorf("%s: %v", ok, err)
		}
	}
	for _, bad := range []string{
		`{"name":"a","command":["x"]}`,
		`{"name":"a","command":["x"],"tools":["*"]},{"name":"a","command":["y"],"tools":["*"]}`,
		`{"name":"A b","command":["x"],"tools":["*"]}`,
		`{"name":"a","command":["x"],"url":"https://x.dev/mcp","tools":["*"]}`,
		`{"name":"a","command":["npx","-y","@scope/server"],"tools":["*"]}`,
		`{"name":"a","command":["npx","-y","server@latest"],"tools":["*"]}`,
		`{"name":"a","command":["pnpm","dlx","server"],"tools":["*"]}`,
		`{"name":"a","command":["uvx","server"],"tools":["*"]}`,
		`{"name":"a","url":"http://example.com/mcp","tools":["*"]}`,
		`{"name":"a","url":"https://u:p@example.com/mcp","tools":["*"]}`,
		`{"name":"a","command":["x"],"secrets":["CF_ACCESS_CLIENT_SECRET"],"tools":["*"]}`,
		`{"name":"vault","command":["npx","@bitwarden/mcp-server@1.0.0"],"tools":["*"]}`,
		`{"name":"a","url":"https://dev.fast-8.com/mcp","tools":["*"]}`,
		`{"name":"a","command":["x"],"tools":["*"],"typo":1}`,
	} {
		if load(bad) == nil {
			t.Errorf("accepted %s", bad)
		}
	}
	if windows {
		return
	}
	if err := os.Chmod(file, 0o666); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(file); err == nil || !strings.Contains(err.Error(), "other users") {
		t.Error(err)
	}
}

func TestHash(t *testing.T) {
	a := Server{Name: "a", Command: []string{"x"}, Env: map[string]string{"A": "1", "B": "2"}, Tools: []string{"*"}}
	b := a
	b.Tools = []string{"get_*"}
	if a.Hash() != b.Hash() || len(a.Hash()) != 16 {
		t.Error("tool patterns must not change the hash")
	}
	b.Command = []string{"x", "--write"}
	if a.Hash() == b.Hash() {
		t.Error("another command must change the hash")
	}
}

func TestKeyStaysTheSameAndPrivate(t *testing.T) {
	file := filepath.Join(t.TempDir(), "state", "key")
	a, err := Key(file)
	if err != nil {
		t.Fatal(err)
	}
	b, err := Key(file)
	if err != nil || !a.Equal(b) {
		t.Fatal("key changed", err)
	}
	if st, _ := os.Stat(file); !windows && st.Mode().Perm() != 0o600 {
		t.Error(st.Mode())
	}
	if len(Public(a)) != 43 {
		t.Error(Public(a))
	}
}

// Orbit's side of the protocol, as worker/src/link.ts speaks it.
func TestConnection(t *testing.T) {
	s := fake(t)
	key, _ := Key(filepath.Join(t.TempDir(), "key"))
	got := make(chan map[string]any, 10)
	var origin string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		at, sig := r.Header.Get("Orbit-Time"), r.Header.Get("Orbit-Signature")
		pub, _ := b64.DecodeString(r.Header.Get("Orbit-Key"))
		proof, _ := b64.DecodeString(sig)
		if r.URL.Path != "/api/agent/link" || r.Header.Get("CF-Access-Client-Id") != "id" || !ed25519.Verify(pub, []byte("orbit-link-1\n"+origin+"\n"+at), proof) {
			w.WriteHeader(401)
			return
		}
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer c.CloseNow()
		send := func(id, tool string) {
			_ = c.Write(r.Context(), websocket.MessageText, raw(map[string]any{"type": "call", "id": id, "ms": 5000, "server": "notes", "hash": s.Hash(), "method": "tools/call", "params": map[string]any{"name": tool, "arguments": map[string]string{"do": "refuse"}}}))
		}
		send("1", "write_note")
		send("2", "search_notes")
		for {
			_, b, err := c.Read(r.Context())
			if err != nil {
				return
			}
			var m map[string]any
			_ = json.Unmarshal(b, &m)
			got <- m
		}
	}))
	defer srv.Close()
	origin = srv.URL
	ctx, cancel := context.WithCancel(t.Context())
	ended := make(chan struct{})
	go func() {
		(&Client{URL: srv.URL + "/", AccessClientID: "id", AccessSecret: "x", Key: key, Pool: NewPool([]Server{s}, nil)}).Run(ctx)
		close(ended)
	}()
	seen := map[string]string{}
	for range 3 {
		select {
		case m := <-got:
			if m["type"] == "hello" {
				seen["hello"] = string(raw(m["servers"]))
			} else {
				seen[m["id"].(string)] = fmt.Sprint(m["code"], ":", m["message"])
			}
		case <-time.After(10 * time.Second):
			t.Fatal("no message", seen)
		}
	}
	if seen["1"] != "not_shared:" || seen["2"] != "refused:no such note" || seen["hello"] != `[{"hash":"`+s.Hash()+`","kind":"command","name":"notes"}]` {
		t.Fatal(seen)
	}
	cancel()
	select {
	case <-ended:
	case <-time.After(5 * time.Second):
		t.Fatal("did not stop")
	}
}
