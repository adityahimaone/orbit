package agent

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestTailmonOmittedMetrics(t *testing.T) {
	nodes, _, err := parseTailmon([]byte(`{"collected_at":"2026-12-24T07:00:00Z","devices":[
		{"hostname":"ok","online":true,"spec_status":"ok","mem_total":100,"disk":[{"target":"/","total":100,"used":0}]},
		{"hostname":"off","online":false,"spec_status":"unavailable","mem_total":100,"mem_used":50}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if ok := nodes[0]; ok.MemPct == nil || *ok.MemPct != 0 || ok.DiskPct == nil || *ok.DiskPct != 0 || ok.LoadAvg != nil {
		t.Fatalf("ok node: %+v", ok)
	}
	if off := nodes[1]; off.MemPct != nil || off.DiskPct != nil {
		t.Fatalf("unknown must stay nil: %+v", off)
	}
}

func TestSecretsOnlyOverHTTPS(t *testing.T) {
	good := Config{URL: "https://orbit.example.com", Token: strings.Repeat("t", 40), AccessClientID: "id", AccessSecret: "s"}
	if err := good.Validate(); err != nil {
		t.Fatal(err)
	}
	for _, c := range []Config{
		{URL: "http://orbit.example.com", Token: good.Token, AccessClientID: "id", AccessSecret: "s"},
		{URL: good.URL, Token: good.Token},
		{URL: good.URL, AccessClientID: "id", AccessSecret: "s"},
	} {
		if c.Validate() == nil {
			t.Fatalf("accepted %q", c.URL)
		}
	}
}

func TestPush(t *testing.T) {
	var body, auth, id string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b := make([]byte, 4096)
		n, _ := r.Body.Read(b)
		body, auth, id = string(b[:n]), r.Header.Get("Authorization"), r.Header.Get("CF-Access-Client-Id")
		if r.URL.Path != "/api/agent/devices" {
			http.Redirect(w, r, "https://login.example", http.StatusFound)
			return
		}
		io.WriteString(w, `{"ok":true,"cron_at":120}`)
	}))
	defer srv.Close()
	snap := Snapshot(context.Background(), map[string]Source{
		"tailscale": func(context.Context) (any, time.Time, error) { return []Node{{Name: "a"}}, time.Unix(0, 0), nil },
		"tailmon": func(context.Context) (any, time.Time, error) {
			return nil, time.Time{}, errors.New("tailmon: unreachable")
		},
	})
	if at, err := Push(context.Background(), Config{URL: srv.URL, Token: "tok", AccessClientID: "cid", AccessSecret: "sec"}, "devices", snap); err != nil || at.Unix() != 120 {
		t.Fatal(at, err)
	}
	if auth != "Bearer tok" || id != "cid" || !strings.Contains(body, `"error":"tailmon: unreachable"`) || !strings.Contains(body, `"collected_at":"1970-01-01T00:00:00Z"`) {
		t.Fatalf("auth=%q id=%q body=%s", auth, id, body)
	}
	if _, err := Push(context.Background(), Config{URL: srv.URL + "/elsewhere"}, "devices", snap); err == nil || !strings.Contains(err.Error(), "302") {
		t.Fatalf("redirect must not be followed: %v", err)
	}
}

func TestMark(t *testing.T) {
	dir, now := t.TempDir(), time.Unix(10_000, 0)
	file := filepath.Join(dir, "accepted")
	if err := Mark(dir, now.Add(-11*time.Minute), now); err == nil {
		t.Fatal("stopped checks must not count as working")
	}
	if _, err := os.Stat(file); err == nil {
		t.Fatal("no mark expected")
	}
	if err := Mark(dir, now.Add(-time.Minute), now); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(file); err != nil {
		t.Fatal(err)
	}
	if err := Mark("", time.Time{}, now); err != nil {
		t.Fatal(err)
	}
}
