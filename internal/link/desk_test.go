package link

import (
	"bufio"
	"context"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func newDesk(t *testing.T, c *Client, p Places) (*Desk, func(op string, args any) map[string]any) {
	t.Helper()
	// A socket path has room for about 100 letters, less than t.TempDir can take.
	dir, err := os.MkdirTemp("", "desk")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	file := filepath.Join(dir, "d.sock")
	d, err := OpenDesk(file)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	if c.Pool == nil {
		c.Pool = NewPool(nil, nil)
	}
	d.Use(c, p, func() {})
	return d, func(op string, args any) map[string]any {
		t.Helper()
		conn, err := net.Dial("unix", file)
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		if _, err := conn.Write(append(raw(map[string]any{"op": op, "args": args}), '\n')); err != nil {
			t.Fatal(err)
		}
		line, err := bufio.NewReader(conn).ReadBytes('\n')
		if err != nil {
			t.Fatal(err)
		}
		var m map[string]any
		if err := json.Unmarshal(line, &m); err != nil {
			t.Fatal(err)
		}
		return m
	}
}

func TestDeskIsOnlyForThisUserAndThereIsOne(t *testing.T) {
	d, ask := newDesk(t, &Client{URL: "https://orbit.example.com/"}, Places{})
	if runtime.GOOS != "windows" {
		st, err := os.Stat(d.file)
		if err != nil || st.Mode().Perm() != 0o600 {
			t.Fatalf("%v %v", st.Mode(), err)
		}
	}
	if _, err := OpenDesk(d.file); err == nil {
		t.Fatal("a second program took the socket")
	}
	s := ask("status", nil)["result"].(map[string]any)
	if s["connected"] != false || s["version"] != Version || s["origin"] != "https://orbit.example.com" || s["waiting"] != false {
		t.Fatal(s)
	}
	for _, op := range []string{"", "nothing", "run"} {
		if m := ask(op, nil); m["code"] != "bad_request" {
			t.Fatal(op, m)
		}
	}
	d.Close()
	// What a sudden end leaves is not in the way.
	_ = os.WriteFile(d.file, nil, 0o600)
	again, err := OpenDesk(d.file)
	if err != nil {
		t.Fatal(err)
	}
	again.Close()
}

func TestDeskPassesQuestionsToOrbit(t *testing.T) {
	d, ask := newDesk(t, &Client{}, Places{})
	question := map[string]any{"op": "card", "args": map[string]any{"title": "x"}}
	if m := ask("orbit", question); m["code"] != "offline" {
		t.Fatal(m)
	}
	reply := func(string) string { return "" }
	gone := d.connected(func(b []byte) error {
		var m struct{ ID, Type, Op string }
		_ = json.Unmarshal(b, &m)
		if m.Type != "desk" || m.Op != "card" || !strings.Contains(string(b), `"title":"x"`) {
			t.Error(string(b))
		}
		if r := reply(m.ID); r != "" {
			go d.answered(m.ID, []byte(r))
		}
		return nil
	})
	reply = func(string) string { return `{"ok":true,"result":{"id":"c_1"}}` }
	if m := ask("orbit", question); m["ok"] != true || m["result"].(map[string]any)["id"] != "c_1" {
		t.Fatal(m)
	}
	reply = func(string) string { return `{"ok":false,"code":"desk_off"}` }
	if m := ask("orbit", question); m["ok"] != false || m["code"] != "desk_off" {
		t.Fatal(m)
	}
	// Cut off while it waits: it may have happened, which is not the same as offline.
	reply = func(string) string { go gone(); return "" }
	if m := ask("orbit", question); m["code"] != "link_lost" {
		t.Fatal(m)
	}
	d.answered("99", nil) // too late: nobody waits
}

func TestDeskPauses(t *testing.T) {
	d, ask := newDesk(t, &Client{}, Places{})
	stopped := make(chan struct{}, 1)
	d.Use(d.client, Places{}, func() { stopped <- struct{}{} })
	if !d.Wait(context.Background()) {
		t.Fatal("not paused yet")
	}
	ask("pause", nil)
	<-stopped
	done := make(chan bool, 1)
	go func() { done <- d.Wait(context.Background()) }()
	select {
	case <-done:
		t.Fatal("went on while paused")
	case <-time.After(50 * time.Millisecond):
	}
	if s := ask("status", nil)["result"].(map[string]any); s["paused"] != true {
		t.Fatal(s)
	}
	ask("resume", nil)
	if !<-done {
		t.Fatal("ended")
	}
	ctx, cancel := context.WithCancel(context.Background())
	ask("pause", nil)
	cancel()
	if d.Wait(ctx) {
		t.Fatal("did not end")
	}
	var none *Desk
	if !none.Wait(ctx) {
		t.Fatal("a server has no desk")
	}
}

func TestDeskAppliesOnlyWhatWasShown(t *testing.T) {
	config := filepath.Join(t.TempDir(), "link.json")
	old, next := `{"servers": []}`, `{"servers": [], "metrics": false}`
	if err := os.WriteFile(config, []byte(old), 0o600); err != nil {
		t.Fatal(err)
	}
	_, ask := newDesk(t, &Client{}, Places{Config: config})
	if m := ask("changes", nil); m["ok"] != true || m["result"] != nil {
		t.Fatal(m)
	}
	wait := func(base string) {
		if err := os.WriteFile(waitingFile(config), raw(waiting{Base: hashOf([]byte(base)), Text: next, At: 7}), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	wait(old)
	shown := ask("changes", nil)["result"].(map[string]any)
	if shown["before"] != old || shown["after"] != next || len(shown["changes"].([]any)) != 1 {
		t.Fatal(shown)
	}
	if m := ask("apply", map[string]any{"hash": "other"}); m["code"] != "config_changed" || content(t, config) != old {
		t.Fatal(m)
	}
	if m := ask("apply", map[string]any{"hash": shown["hash"]}); m["ok"] != true || content(t, config) != next {
		t.Fatal(m)
	}
	// One that no longer fits is explained, and can be thrown away.
	wait(old)
	shown = ask("changes", nil)["result"].(map[string]any)
	if shown["problem"] == nil {
		t.Fatal(shown)
	}
	ask("discard", map[string]any{"hash": shown["hash"]})
	if m := ask("changes", nil); m["result"] != nil {
		t.Fatal(m)
	}
}

func TestLastLines(t *testing.T) {
	file := filepath.Join(t.TempDir(), "log")
	_ = os.WriteFile(file, []byte(strings.Repeat("a line of the log\n", 10_000)+"the end\n"), 0o600)
	l := lastLines(file, 3)
	if len(l) != 3 || l[2] != "the end" || l[0] != "a line of the log" {
		t.Fatal(l)
	}
	if len(lastLines(file+"x", 3)) != 0 {
		t.Fatal("no log is no lines")
	}
}

func TestDeskKeepsWhatTheAppReadOnTheMac(t *testing.T) {
	var d Desk
	if _, err := d.do(deskAsk{Op: "care", Args: json.RawMessage(`{"temp_c":54.5,"fan_rpm":0,"mem_pressure":"normal","reclaimable_bytes":null}`)}); err != nil {
		t.Fatal(err)
	}
	got := raw(Reading{Host: "mac", Care: d.said()})
	if want := `{"host":"mac","temp_c":54.5,"fan_rpm":0,"mem_pressure":"normal"}`; string(got) != want {
		t.Fatalf("got %s", got)
	}
	d.careAt = time.Now().Add(-careFresh - time.Second)
	if d.said() != (Care{}) {
		t.Fatal("an old word still counts")
	}
}

func TestDeskSaysWhyItCanNotStart(t *testing.T) {
	dir := t.TempDir()
	p := Places{Config: filepath.Join(dir, "link.json"), Log: filepath.Join(dir, "link.log")}
	if err := os.WriteFile(p.Log, []byte("one\ntwo\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	c := &Client{}
	d, ask := newDesk(t, c, p)
	back := make(chan bool)
	go func() { back <- d.Broken(t.Context(), p, &Error{Code: "bad_address", Message: "no URL"}) }()
	state := func() map[string]any { return ask("status", nil)["result"].(map[string]any) }
	for state()["broken"] != "bad_address" {
		time.Sleep(time.Millisecond)
	}
	if s := state(); s["problem"] != "no URL" || s["connected"] != false {
		t.Fatal(s)
	}
	if m := ask("log", nil); len(m["result"].(map[string]any)["lines"].([]any)) != 2 {
		t.Fatal(m)
	}
	if m := ask("orbit", map[string]any{"op": "state"}); m["code"] != "offline" {
		t.Fatal(m)
	}
	if m := ask("restart", nil); m["ok"] != true || !<-back {
		t.Fatal(m)
	}
	d.Use(c, p, func() {})
	if s := state(); s["broken"] != "" || s["problem"] != "" {
		t.Fatal(s)
	}
	// Correcting the file is enough too.
	go func() { back <- d.Broken(t.Context(), p, &Error{Code: "bad_config"}) }()
	time.Sleep(50 * time.Millisecond)
	if err := os.WriteFile(p.Config, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if !<-back {
		t.Fatal("did not see the new file")
	}
}

func TestAddressAndMark(t *testing.T) {
	for in, want := range map[string]string{"": "", " orbit.example.com ": "https://orbit.example.com", "http://localhost:1": "http://localhost:1", "https://orbit.example.com": "https://orbit.example.com"} {
		if got := Address(in); got != want {
			t.Fatalf("%q: %q", in, got)
		}
	}
	if _, err := Parse([]byte("\ufeff{\"servers\":[]}")); err != nil {
		t.Fatal(err)
	}
}

type values map[string]string

func (v values) Get(n string) (string, bool, error) { s, ok := v[n]; return s, ok, nil }
func (v values) Set(n, s string) error              { v[n] = s; return nil }

func TestLoadSecretsReadsACorrectedValueAgain(t *testing.T) {
	for _, n := range []string{OrbitURL, AccessID, AccessSecret} {
		t.Setenv(n, "")
		t.Cleanup(func() { stored.Delete(n) })
	}
	t.Setenv(AccessID, "from outside")
	v := values{OrbitURL: "http://wrong.example.com", AccessID: "x", AccessSecret: "b"}
	if missing, err := LoadSecrets(v, nil); err != nil || len(missing) != 0 {
		t.Fatal(missing, err)
	}
	v[OrbitURL] = "orbit.example.com"
	if _, err := LoadSecrets(v, nil); err != nil {
		t.Fatal(err)
	}
	if os.Getenv(OrbitURL) != "https://orbit.example.com" || os.Getenv(AccessID) != "from outside" {
		t.Fatal(os.Getenv(OrbitURL), os.Getenv(AccessID))
	}
}
