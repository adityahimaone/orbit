package usage

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/klauspost/compress/zstd"
)

func write(t *testing.T, name string, data []byte, mode os.FileMode) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(name), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, data, mode); err != nil {
		t.Fatal(err)
	}
}

func TestCollect(t *testing.T) {
	home, now := t.TempDir(), time.Now().UTC()
	day, stamp := now.Format(time.DateOnly), now.Format(time.RFC3339Nano)

	record := `{"type":"message","id":"a","timestamp":"` + stamp + `","model":"deepseek/flash","usage":{"inputTokens":100,"cacheReadTokens":60,"cacheWriteTokens":10,"outputTokens":5,"costUsd":0.25},"message":{"content":"SECRET PROMPT"}}` + "\n"
	cc := filepath.Join(home, ".commandcode", "projects", "secret-project")
	write(t, filepath.Join(cc, "one.jsonl"), []byte(`{"type":"session","id":"s","cwd":"/SECRET"}`+"\n"+record), 0o600)
	// A fork copies the record, and the sidecars are not transcripts.
	write(t, filepath.Join(cc, "two.jsonl"), []byte(record), 0o600)
	write(t, filepath.Join(cc, "one.checkpoints.jsonl"), []byte(record), 0o600)

	z, _ := zstd.NewWriter(nil)
	header := `{"type":"request/header","time":1,"data":{"model":"deepseek-chat"}}` + "\n"
	event := `{"type":"assistant/message","time":` + jsonInt(now.UnixMilli()) + `,"data":{"usage":{"inputTokens":7,"outputTokens":2,"reasoningTokens":1,"cacheReadTokens":3}}}` + "\n"
	// Two frames, as the harness appends them.
	packed := append(z.EncodeAll([]byte(header), nil), z.EncodeAll([]byte(event), nil)...)
	write(t, filepath.Join(home, ".dsh", "sessions", "p", "s1", "session.v3.jsonl.zstd"), packed, 0o600)
	write(t, filepath.Join(home, ".dsh", "sessions", "p", "s1", "session.jsonl"), []byte(header+strings.Replace(event, `"inputTokens":7`, `"inputTokens":999`, 1)), 0o600)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer sk-test" {
			w.WriteHeader(401)
			return
		}
		_, _ = w.Write([]byte(`{"is_available":true,"balance_infos":[{"currency":"USD","total_balance":"4.20"}]}`))
	}))
	defer server.Close()

	o := Options{Home: home, Now: now, DeepSeekKey: "sk-test", BalanceURL: server.URL}
	if runtime.GOOS != "windows" {
		t3 := filepath.Join(home, "t3")
		write(t, t3, []byte(`#!/bin/sh
echo '{"buckets":[{"day":"`+day+`","provider":"claude","model":"sonnet","sourcePath":"/SECRET","totals":{"uncachedInputTokens":1,"cachedInputTokens":2,"cacheCreationTokens":3,"outputTokens":4},"costUsd":1.5,"cacheSavingsUsd":0.5,"categoryCostUsd":{"input":1,"cacheRead":0.5,"cacheWrite":0,"output":0}}],"sources":[{"fingerprint":{"provider":"claude","resolvedHomePath":"/SECRET"},"status":"ok","distinctSessions":7}],"accessRequests":[{"provider":"codex","paths":["/SECRET"]}]}'
`), 0o700)
		o.T3 = []string{t3}
	}
	r := Collect(context.Background(), o)
	b, _ := json.Marshal(r)
	if strings.Contains(string(b), "SECRET") || strings.Contains(string(b), "secret-project") || strings.Contains(string(b), "sk-test") {
		t.Fatalf("leaked: %s", b)
	}
	rows := map[string]Row{}
	for _, row := range r.Rows {
		rows[row.Tool] = row
	}
	if got := rows["commandcode"]; got.Input != 30 || got.CacheRead != 60 || got.Cost != 0.25 || got.Model != "flash" {
		t.Errorf("command code %+v", got)
	}
	if got := rows["dsh"]; got.Input != 7 || got.Output != 3 || got.Unpriced != 13 || got.Model != "deepseek-chat" {
		t.Errorf("dsh %+v", got)
	}
	if len(r.Balances) != 1 || r.Balances[0].Total != 4.2 {
		t.Errorf("balance %+v", r.Balances)
	}
	if o.T3 != nil {
		if got := rows["claude"]; got.Cost != 1.5 || got.CacheWrite != 3 || got.CostCacheRead != 0.5 {
			t.Errorf("claude %+v", got)
		}
		if len(r.Problems) != 1 || r.Problems[0] != (Problem{"codex", "access_needed"}) {
			t.Errorf("problems %+v", r.Problems)
		}
	}
}

func jsonInt(n int64) string { b, _ := json.Marshal(n); return string(b) }

func TestT3Failures(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs a shell")
	}
	bin := filepath.Join(t.TempDir(), "t3")
	write(t, bin, []byte("#!/bin/sh\necho 'Usage requires a running T3 Code server.' >&2\nexit 1\n"), 0o700)
	r := Collect(context.Background(), Options{Home: t.TempDir(), Now: time.Now(), T3: []string{bin}})
	if len(r.Problems) != 1 || r.Problems[0].Code != "t3_not_running" || len(r.Rows) != 0 {
		t.Errorf("%+v", r)
	}
}

func TestEnvironmentCarriesNoSecrets(t *testing.T) {
	t.Setenv("NOTES_TOKEN", "secret")
	t.Setenv("ORBIT_COMPUTER_TOKEN", "secret")
	got := strings.Join(environment("/x/bin"), "\n")
	if strings.Contains(got, "secret") || !strings.Contains(got, "PATH=/x/bin") {
		t.Fatal(got)
	}
}
