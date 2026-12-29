//go:build unix

package link

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

const uuid = "11111111-2222-4333-8444-555555555555"

// fake puts a "claude" on PATH that records how it was started. The lines it prints are the
// ones that Claude Code 2.1.358 printed, cut down to what is read.
func fakeClaude(t *testing.T, body string) (dir string) {
	t.Helper()
	dir = t.TempDir()
	script := "#!/bin/sh\necho \"$@\" > \"" + dir + "/args\"\nenv > \"" + dir + "/env\"\ncat > \"" + dir + "/stdin\"\n" + body + "\n"
	if err := os.WriteFile(filepath.Join(dir, "claude"), []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+":/usr/bin:/bin")
	return dir
}

const answers = `cat <<'END'
{"type":"system","subtype":"init","session_id":"s"}
{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hal"}}}
{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"lo"}}}
{"type":"stream_event","parent_tool_use_id":"x","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"helper"}}}
{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"ls"}}]}}
{"type":"something_new"}
{"type":"result","subtype":"success","is_error":false,"result":"Done.","session_id":"11111111-2222-4333-8444-555555555555","permission_denials":[{"tool_name":"Write","tool_input":{"file_path":"/x"}}]}
END`

func runner(t *testing.T, runs Runs) (*Runner, string) {
	t.Helper()
	ws := t.TempDir()
	if runs.Workspaces == nil {
		runs.Workspaces = []Workspace{{ID: "app", Path: ws, Harness: []string{"claude"}}}
	}
	if err := runs.check(); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(t.TempDir(), "runs")
	r, err := NewRunner(runs, dir, []string{"NOTES_TOKEN"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(r.Close)
	// No tool server: these tests look at exactly what a harness is given.
	r.asker = nil
	return r, dir
}

// until collects the events of a run up to its end.
func until(t *testing.T, r *Runner, id string) []Event {
	t.Helper()
	sent, all := map[string]int{}, []Event{}
	for start := time.Now(); time.Since(start) < 20*time.Second; time.Sleep(10 * time.Millisecond) {
		for _, b := range r.pending(sent) {
			if b.ID != id {
				continue
			}
			all = append(all, b.Events...)
			if all[len(all)-1].Kind == "done" {
				return all
			}
		}
	}
	t.Fatalf("no end: %+v", all)
	return nil
}

func spec(id string) Spec {
	return Spec{ID: id, Workspace: "app", Harness: "claude", Prompt: "--help; rm -rf /", Session: uuid}
}

func TestRun(t *testing.T) {
	dir := fakeClaude(t, answers)
	t.Setenv("ORBIT_URL", "https://orbit.example.com")
	t.Setenv("CF_ACCESS_CLIENT_SECRET", "secret")
	t.Setenv("NOTES_TOKEN", "secret")
	r, journal := runner(t, Runs{})
	r.Start(spec("r_aaaaaaaaaaa"))
	got := until(t, r, "r_aaaaaaaaaaa")
	end := got[len(got)-1]
	if !end.OK || end.Text != "Done." || end.Session != uuid || len(end.Denied) != 1 || end.Denied[0] != "Write /x" {
		t.Fatalf("end %+v", end)
	}
	said := ""
	for i, e := range got {
		if e.Seq != i+1 {
			t.Fatalf("seq %+v", got)
		}
		said += e.Text
		if e.Kind == "tool" && (e.Tool != "Bash" || e.Text != "ls") {
			t.Fatalf("tool %+v", e)
		}
	}
	if !strings.Contains(said, "Hallo") || strings.Contains(said, "helper") {
		t.Fatalf("said %q", said)
	}
	read := func(name string) string { b, _ := os.ReadFile(filepath.Join(dir, name)); return string(b) }
	if a := read("args"); strings.Contains(a, "rm -rf") || !strings.Contains(a, "--permission-mode default --session-id "+uuid) {
		t.Fatalf("args %q", a)
	}
	if read("stdin") != "--help; rm -rf /" {
		t.Fatal("the task goes in on standard input")
	}
	if env := read("env"); strings.Contains(env, "secret") || strings.Contains(env, "ORBIT_") {
		t.Fatalf("env %q", env)
	}

	// Kept until confirmed, then forgotten.
	file := filepath.Join(journal, "r_aaaaaaaaaaa.jsonl")
	if again := r.pending(map[string]int{}); len(again) != 1 || len(again[0].Events) != len(got) {
		t.Fatal("a new connection gets everything that is not confirmed")
	}
	r.Ack("r_aaaaaaaaaaa", end.Seq-1)
	if left := r.pending(map[string]int{}); len(left[0].Events) != 1 {
		t.Fatal("confirmed events are not sent again")
	}
	r.Ack("r_aaaaaaaaaaa", end.Seq)
	if _, err := os.Stat(file); !os.IsNotExist(err) || len(r.Known()) != 0 {
		t.Fatal("a confirmed run is forgotten")
	}
}

func TestRunRefused(t *testing.T) {
	fakeClaude(t, answers)
	r, _ := runner(t, Runs{})
	for i, change := range []func(*Spec){
		func(s *Spec) { s.Workspace = "other" },
		func(s *Spec) { s.Harness = "sh" },
		func(s *Spec) { s.Session = "--dangerously-skip-permissions" },
		func(s *Spec) { s.Model = "-x" },
		func(s *Spec) { s.Prompt = " " },
	} {
		s := spec("r_bbbbbbbbbb" + string(rune('a'+i)))
		change(&s)
		r.Start(s)
		got := until(t, r, s.ID)
		if len(got) != 1 || got[0].OK || (got[0].Code != "not_shared" && got[0].Code != "bad_request") {
			t.Fatalf("%d: %+v", i, got)
		}
	}
}

func TestStopAndCut(t *testing.T) {
	// The harness ignores the polite signal and leaves a helper behind.
	fakeClaude(t, "trap '' TERM\nsleep 60 &\nsleep 60")
	r, journal := runner(t, Runs{})
	r.Start(spec("r_ccccccccccc"))
	r.Start(spec("r_ddddddddddd")) // the same folder: waits
	time.Sleep(300 * time.Millisecond)
	start := time.Now()
	r.Stop("r_ddddddddddd")
	if got := until(t, r, "r_ddddddddddd"); got[len(got)-1].Code != "stopped" || len(got) != 2 {
		t.Fatalf("waiting run %+v", got)
	}
	r.Stop("r_ccccccccccc")
	if got := until(t, r, "r_ccccccccccc"); got[len(got)-1].Code != "stopped" {
		t.Fatalf("working run %+v", got)
	}
	if d := time.Since(start); d > 10*time.Second {
		t.Fatalf("stopping took %s", d)
	}

	// A sudden end: the journal has no end, so the next start says so.
	b, _ := json.Marshal(Event{Seq: 1, Kind: "started"})
	if err := os.WriteFile(filepath.Join(journal, "r_eeeeeeeeeee.jsonl"), append(b, []byte("\n{\"seq\":2,\"ki")...), 0o600); err != nil {
		t.Fatal(err)
	}
	again, err := NewRunner(r.cfg, journal, nil)
	if err != nil {
		t.Fatal(err)
	}
	got := until(t, again, "r_eeeeeeeeeee")
	if len(got) != 2 || got[1].Code != "interrupted" || got[1].Seq != 2 {
		t.Fatalf("after a restart %+v", got)
	}
}

func TestRunsFile(t *testing.T) {
	ws := t.TempDir()
	ok := func(w Workspace) error { c := Runs{Workspaces: []Workspace{w}}; return c.check() }
	good := Workspace{ID: "app", Path: ws, Harness: []string{"claude"}}
	if err := ok(good); err != nil {
		t.Fatal(err)
	}
	home, _ := os.UserHomeDir()
	clone := t.TempDir()
	_ = os.Mkdir(filepath.Join(clone, ".git"), 0o700)
	_ = os.WriteFile(filepath.Join(clone, ".git", "config"), []byte("url = https://dev.fast-8.com:9874/x.git"), 0o600)
	for name, change := range map[string]func(*Workspace){
		"office id":    func(w *Workspace) { w.ID = "fast8-app" },
		"office clone": func(w *Workspace) { w.Path = clone },
		"home":         func(w *Workspace) { w.Path = home },
		"root":         func(w *Workspace) { w.Path = "/" },
		"relative":     func(w *Workspace) { w.Path = "code" },
		"harness":      func(w *Workspace) { w.Harness = []string{"bash"} },
		"permission":   func(w *Workspace) { w.Permission = "yolo" },
	} {
		w := good
		change(&w)
		if ok(w) == nil {
			t.Errorf("%s was accepted", name)
		}
	}
}

// A start and an end must not wait for the slow round in which words are gathered.
func TestStateChangesAreSentAtOnce(t *testing.T) {
	fakeClaude(t, "sleep 1\n"+answers)
	r, _ := runner(t, Runs{})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	got := make(chan string, 100)
	go r.deliver(ctx, func(b []byte) error {
		var m batch
		if err := json.Unmarshal(b, &m); err != nil {
			return err
		}
		for _, e := range m.Events {
			got <- e.Kind
		}
		return nil
	})
	time.Sleep(100 * time.Millisecond) // deliver is now waiting
	r.Start(Spec{ID: "r_aaaaaaaaaaa", Workspace: "app", Harness: "claude", Prompt: "x", Session: uuid})
	for _, want := range []string{"started", "done"} {
		limit := time.After(1700 * time.Millisecond)
		if want == "started" {
			limit = time.After(500 * time.Millisecond)
		}
		for seen := false; !seen; {
			select {
			case kind := <-got:
				seen = kind == want
			case <-limit:
				t.Fatalf("%q was not sent in time", want)
			}
		}
	}
}

func TestPlanAndUsage(t *testing.T) {
	var got []Event
	r := &claudeReader{emit: func(e Event) { got = append(got, e) }}
	r.line([]byte(`{"type":"assistant","message":{"content":[{"type":"tool_use","name":"TodoWrite","input":{"todos":[{"content":"Read it","status":"completed"},{"content":"Fix it","status":"pending"}]}}]}}`))
	r.line([]byte(`{"type":"result","subtype":"success","result":"ok","num_turns":3,"total_cost_usd":0.12,"usage":{"input_tokens":10,"cache_read_input_tokens":90,"output_tokens":5}}`))
	end, _ := r.result()
	if len(got) != 1 || got[0].Kind != "plan" || len(got[0].Steps) != 2 || got[0].Steps[1].State != "pending" {
		t.Fatalf("%+v", got)
	}
	if end.Usage == nil || *end.Usage != (Usage{In: 100, Out: 5, Turns: 3, Cost: 0.12}) {
		t.Fatalf("%+v", end.Usage)
	}
}

// A check is the owner's own command: it runs where the harness worked, without a shell.
func TestChecksAndFiles(t *testing.T) {
	fakeClaude(t, answers)
	ws := t.TempDir()
	for name, body := range map[string]string{"main.go": "x", ".env": "A=1", "key.pem": "k"} {
		if err := os.WriteFile(filepath.Join(ws, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	r, _ := runner(t, Runs{Workspaces: []Workspace{{ID: "app", Path: ws, Harness: []string{"claude"}, Checks: []string{"ls main.go", "false ; touch pwned"}}}})
	r.Start(spec("r_aaaaaaaaaaa"))
	var checks []Event
	for _, e := range until(t, r, "r_aaaaaaaaaaa") {
		if e.Kind == "check" {
			checks = append(checks, e)
		}
	}
	if len(checks) != 2 || !checks[0].OK || checks[1].OK {
		t.Fatalf("%+v", checks)
	}
	if _, err := os.Stat(filepath.Join(ws, "pwned")); err == nil {
		t.Fatal("a shell read the line")
	}
	got, err := r.Files(context.Background(), "app")
	if err != nil || !slices.Equal(got["files"].([]string), []string{"main.go"}) {
		t.Fatal(got, err)
	}
	if _, err := r.Files(context.Background(), "other"); err == nil {
		t.Fatal("listed a folder that is not shared")
	}
}

func TestANewCheckOpens(t *testing.T) {
	w := Workspace{ID: "app", Path: "/x", Checks: []string{"go test ./..."}}
	more := w
	more.Checks = []string{"go test ./...", "rm -rf /"}
	d := Compare(File{Runs: &Runs{Workspaces: []Workspace{w}}}, File{Runs: &Runs{Workspaces: []Workspace{more}}})
	if len(d) != 1 || !d[0].Opens {
		t.Fatalf("%+v", d)
	}
}

func TestLimitsOfOrbit(t *testing.T) {
	a := arguments(Workspace{Permission: "plan"}, Spec{Harness: "claude", Session: uuid, Turns: 5, Budget: 0.5})
	if got := strings.Join(a, " "); !strings.Contains(got, "--max-turns 5 --max-budget-usd 0.50") {
		t.Fatal(got)
	}
}

// dsh refuses "--patch" once it has read an option of the headless profile.
func TestDshOptionsOfARunComeFirst(t *testing.T) {
	args := arguments(Workspace{Permission: "full"}, Spec{Harness: "dsh"})
	got := strings.Join(withExtra("dsh", args, []string{"--patch", "f"}), " ")
	if got != "--profile headless --patch f --json --permission-mode danger-full-access -" {
		t.Fatal(got)
	}
}
