//go:build unix

package link

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestParseModels(t *testing.T) {
	out := "\x1b[32m⠋ Fetching available models...\x1b[0m\r\nAvailable models:\n\n  gemini-3-pro      Gemini 3 Pro\n  * claude-sonnet-5-6  Claude Sonnet 5.6\nanthropic/claude-opus-5\nerror: not signed in\n"
	got := parseModels(out)
	want := []Model{{ID: "gemini-3-pro", Label: "Gemini 3 Pro"}, {ID: "claude-sonnet-5-6", Label: "Claude Sonnet 5.6"}, {ID: "anthropic/claude-opus-5"}}
	if !slices.Equal(got, want) {
		t.Fatalf("%+v", got)
	}
}

func TestCatalog(t *testing.T) {
	dir := fakeClaude(t, "exit 0")
	t.Setenv("HOME", t.TempDir())
	agy := "#!/bin/sh\nif [ \"$1\" = models ]; then echo 'gemini-3-pro  Gemini 3 Pro'; else echo 'agy 1.4.2'; fi\n"
	if err := os.WriteFile(filepath.Join(dir, "agy"), []byte(agy), 0o700); err != nil {
		t.Fatal(err)
	}
	r, _ := runner(t, Runs{})
	got := r.Catalog(context.Background())
	i := slices.IndexFunc(got, func(h Harness) bool { return h.ID == "agy" })
	if i < 0 || got[i].Version != "1.4.2" || len(got[i].Models) != 1 || !slices.Contains(got[i].Efforts, "max") {
		t.Fatalf("%+v", got)
	}
	if !slices.ContainsFunc(got, func(h Harness) bool { return h.ID == "claude" && len(h.Models) > 0 }) {
		t.Fatalf("%+v", got)
	}
}

const agyAnswers = `cat <<'END'
{"event":"init","conversation_id":"conv-12345678","init":{"cwd":"/x"}}
{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"Hi"}}
{"event":"step_update","step_update":{"step_index":2,"state":"ACTIVE","step_type":"tool","tool_name":"run_command","tool_info":{"name":"run_command","parameters":{"CommandLine":"ls"}}}}
{"event":"step_update","step_update":{"step_index":2,"state":"DONE","step_type":"tool","tool_name":"run_command"}}
{"event":"result","result":{"conversation_id":"conv-12345678","status":"SUCCESS","response":"Done."}}
END`

// A fake agy: the task must arrive on standard input, never as an argument.
func TestAgyRun(t *testing.T) {
	dir := fakeClaude(t, "exit 1")
	script := "#!/bin/sh\necho \"$@\" > \"" + dir + "/args\"\ncat > \"" + dir + "/stdin\"\n" + agyAnswers + "\n"
	if err := os.WriteFile(filepath.Join(dir, "agy"), []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	ws := t.TempDir()
	r, _ := runner(t, Runs{Workspaces: []Workspace{{ID: "app", Path: ws, Harness: []string{"agy"}, Permission: "plan"}}})
	s := spec("r_aaaaaaaaaaa")
	s.Harness, s.Session, s.Model, s.Effort = "agy", "", "gemini-3-pro", "high"
	r.Start(s)
	got := until(t, r, s.ID)
	end := got[len(got)-1]
	if !end.OK || end.Text != "Done." || end.Session != "conv-12345678" {
		t.Fatalf("%+v", end)
	}
	tools := 0
	for _, e := range got {
		if e.Kind == "tool" {
			tools++
			if e.Text != "ls" {
				t.Fatalf("%+v", e)
			}
		}
	}
	args, _ := os.ReadFile(filepath.Join(dir, "args"))
	stdin, _ := os.ReadFile(filepath.Join(dir, "stdin"))
	if tools != 1 || strings.Contains(string(args), "rm -rf") || !strings.Contains(string(args), "--mode plan --model gemini-3-pro --effort high") || !strings.HasPrefix(string(stdin), `{"event":"user","message":{"content":"--help; rm -rf /"}}`) {
		t.Fatalf("tools %d, args %s, stdin %s", tools, args, stdin)
	}
}

func TestEffortIsChecked(t *testing.T) {
	fakeClaude(t, "exit 0")
	r, _ := runner(t, Runs{})
	s := spec("r_aaaaaaaaaaa")
	s.Effort = "--dangerously-skip-permissions"
	r.Start(s)
	got := until(t, r, s.ID)
	if got[len(got)-1].Code != "bad_request" {
		t.Fatalf("%+v", got)
	}
}
