//go:build unix

package link

import (
	"context"
	"encoding/base64"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func repo(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("GIT_CONFIG_GLOBAL", "/dev/null")
	t.Setenv("GIT_CONFIG_SYSTEM", "/dev/null")
	for _, kv := range [][2]string{{"GIT_AUTHOR_NAME", "a"}, {"GIT_AUTHOR_EMAIL", "a@b"}, {"GIT_COMMITTER_NAME", "a"}, {"GIT_COMMITTER_EMAIL", "a@b"}} {
		t.Setenv(kv[0], kv[1])
	}
	_ = os.Mkdir(filepath.Join(dir, "app"), 0o700)
	_ = os.WriteFile(filepath.Join(dir, "app", "main.txt"), []byte("one\n"), 0o600)
	for _, args := range [][]string{{"init", "-q", "-b", "main"}, {"add", "-A"}, {"commit", "-qm", "start"}} {
		c := exec.Command("git", args...)
		c.Dir = dir
		if out, err := c.CombinedOutput(); err != nil {
			t.Fatal(string(out))
		}
	}
	return dir
}

func out(t *testing.T, dir string, args ...string) string {
	t.Helper()
	c := exec.Command("git", args...)
	c.Dir = dir
	b, err := c.Output()
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSpace(string(b))
}

func diffOf(events []Event) (s string) {
	for _, e := range events {
		if e.Kind == "diff" {
			s += e.Text
		}
	}
	return s
}

const card = "c_aaaaaaaaaaa"

func TestWorktree(t *testing.T) {
	// The harness changes files, reads the attachment, and points git somewhere else.
	fakeClaude(t, `cat .orbit-attachments/note.txt > copied.txt
echo two >> main.txt
printf 'gitdir: /tmp/nowhere\n' > ../.git
printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"result":"Which one?\n`+"```"+`question\n{\"question\":\"Which colour?\",\"options\":[\"blue\",\"red\"]}\n`+"```"+`"}'`)
	dir := repo(t)
	r, _ := runner(t, Runs{Workspaces: []Workspace{{ID: "app", Path: filepath.Join(dir, "app"), Harness: []string{"claude"}}}})
	s := spec("r_aaaaaaaaaaa")
	s.Card = card
	s.Files = []Attachment{{Name: "note.txt", Data: base64.StdEncoding.EncodeToString([]byte("attached\n"))}}
	r.Start(s)
	got := until(t, r, s.ID)
	end := got[len(got)-1]
	if !end.OK || end.Question != "Which colour?" || len(end.Options) != 2 {
		t.Fatalf("end %+v", end)
	}
	diff := diffOf(got)
	if !strings.Contains(diff, "+two") || !strings.Contains(diff, "+attached") || strings.Contains(diff, "orbit-attachments") {
		t.Fatalf("diff %q", diff)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "app", "main.txt")); string(b) != "one\n" {
		t.Fatal("the checkout of the owner was touched")
	}

	res, err := r.Review(context.Background(), "app", card, Verdict{Action: "approve", Title: "Add two"})
	if err != nil {
		t.Fatal(err)
	}
	if res["branch"] != "sy/"+card || out(t, dir, "log", "-1", "--format=%s", "sy/"+card) != "orbit: Add two" {
		t.Fatalf("approved %+v", res)
	}
	if files := out(t, dir, "ls-tree", "-r", "--name-only", "sy/"+card); strings.Contains(files, "orbit-attachments") || !strings.Contains(files, "app/copied.txt") {
		t.Fatalf("committed %q", files)
	}
	if strings.Count(out(t, dir, "worktree", "list"), "\n") != 0 {
		t.Fatal("the worktree is still there")
	}

	// The next run of the card goes on from its branch, and can be thrown away.
	s.ID, s.Files = "r_bbbbbbbbbbb", nil
	r.Start(s)
	if d := diffOf(until(t, r, s.ID)); !strings.Contains(d, "+two") {
		t.Fatalf("second diff %q", d)
	}
	if _, err := r.Review(context.Background(), "app", card, Verdict{Action: "discard"}); err != nil {
		t.Fatal(err)
	}
	if out(t, dir, "branch", "--list", "sy/*") != "" {
		t.Fatal("the branch is still there")
	}
}

func TestOtherHarnesses(t *testing.T) {
	// Lines as Command Code 1.100.3 and dsh 0.3.0 write them.
	for _, c := range []struct {
		name, script, code, session, said string
	}{
		{"cmd", `printf '%s\n' '{"type":"event","event":{"type":"text_delta","delta":"hi"}}' '{"type":"event","event":{"type":"tool_queued","toolName":"shell","input":{"command":"ls"}}}' '{"type":"result","subtype":"success","sessionId":"abc-12345678","finalText":"Done"}'`, "", "abc-12345678", "hi"},
		{"cmd", `printf '%s\n' '{"type":"result","subtype":"error","finalText":"","error":"Error: Not authenticated."}'; exit 3`, "auth", "", ""},
		{"dsh", `printf '%s\n' '{"type":"session","sessionId":"session-12345678"}' '{"type":"status","phase":"turn_start"}' '{"type":"text","text":"hi"}' '{"type":"tool_call","tool":"bash","input":{"command":"ls"}}' '{"type":"final","sessionId":"session-12345678","reason":{"kind":"completed"},"text":"Done"}'`, "", "session-12345678", "hi"},
		{"dsh", `printf '%s\n' '{"type":"session","sessionId":"session-12345678"}' '{"type":"final","reason":{"kind":"error","error":{"message":"no API key","code":"MISSING_CREDENTIAL"}},"text":""}'; exit 1`, "auth", "session-12345678", ""},
	} {
		dir := fakeClaude(t, c.script)
		if err := os.Rename(filepath.Join(dir, "claude"), filepath.Join(dir, c.name)); err != nil {
			t.Fatal(err)
		}
		r, _ := runner(t, Runs{Workspaces: []Workspace{{ID: "app", Path: t.TempDir(), Harness: []string{c.name}}}})
		s := spec("r_aaaaaaaaaaa")
		s.Harness, s.Session = c.name, ""
		r.Start(s)
		got := until(t, r, s.ID)
		end := got[len(got)-1]
		said := ""
		for _, e := range got {
			if e.Kind == "text" {
				said += e.Text
			}
		}
		if end.Code != c.code || end.OK != (c.code == "") || end.Session != c.session || !strings.Contains(said, c.said) {
			t.Fatalf("%s: %+v", c.name, got)
		}
		args, _ := os.ReadFile(filepath.Join(dir, "args"))
		if strings.Contains(string(args), "session-") || strings.Contains(string(args), "--resume") || strings.Contains(string(args), "yolo") {
			t.Fatalf("%s args %q", c.name, args)
		}
		if in, _ := os.ReadFile(filepath.Join(dir, "stdin")); string(in) != s.Prompt {
			t.Fatalf("%s reads the task from stdin", c.name)
		}
	}
}

func TestKeepSomeAndPush(t *testing.T) {
	fakeClaude(t, `echo two >> main.txt; echo new > extra.txt; printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"result":"ok"}'`)
	dir := repo(t)
	bare := t.TempDir()
	out(t, bare, "init", "-q", "--bare")
	out(t, dir, "remote", "add", "origin", bare)
	app := filepath.Join(dir, "app")
	r, _ := runner(t, Runs{Workspaces: []Workspace{{ID: "app", Path: app, Harness: []string{"claude"}}}})
	s := spec("r_aaaaaaaaaaa")
	s.Card = card
	r.Start(s)
	until(t, r, s.ID)

	// Only main.txt is kept, with the owner's own message.
	res, err := r.Review(context.Background(), "app", card, Verdict{Action: "approve", Message: "Two lines", Paths: []string{"app/main.txt"}, Push: true})
	if err != nil {
		t.Fatal(err)
	}
	if res["push_error"] != "push_off" || out(t, bare, "branch", "--list") != "" {
		t.Fatalf("pushed without being allowed: %+v", res)
	}
	if files := out(t, dir, "ls-tree", "-r", "--name-only", "sy/"+card); files != "app/main.txt" || out(t, dir, "log", "-1", "--format=%s", "sy/"+card) != "Two lines" {
		t.Fatalf("committed %q", files)
	}
	if _, err := r.Review(context.Background(), "app", card, Verdict{Action: "push"}); err == nil {
		t.Fatal("push must be off by default")
	}
	r.cfg.Workspaces[0].Push = true
	if res, err = r.Review(context.Background(), "app", card, Verdict{Action: "push"}); err != nil || res["pushed"] != true {
		t.Fatal(res, err)
	}
	if got := out(t, bare, "branch", "--list", "--format=%(refname:short)"); got != "sy/"+card {
		t.Fatalf("remote has %q", got)
	}
}

func TestCompareURL(t *testing.T) {
	for remote, want := range map[string]string{
		"git@github.com:a/b.git":          "https://github.com/a/b/compare/sy/x?expand=1",
		"https://x:token@github.com/a/b":  "https://github.com/a/b/compare/sy/x?expand=1",
		"https://gitlab.com/a/b":          "",
		"https://evil.com/github.com/a/b": "",
	} {
		if got := compareURL(remote, "sy/x"); got != want {
			t.Fatal(remote, got)
		}
	}
}

func TestDeskShowsWorktrees(t *testing.T) {
	dir := repo(t)
	s := trees{dir: t.TempDir()}
	card := "c_abcdefghijk"
	w, _, err := s.open(context.Background(), Workspace{ID: "orbit", Path: dir}, card)
	if err != nil {
		t.Fatal(err)
	}
	c := &Client{Runs: &Runner{trees: s, active: 1, runs: map[string]*run{"r_1": {spec: Spec{Card: card, Harness: "claude"}, running: true}, "r_2": {done: true}}}}
	_, ask := newDesk(t, c, Places{})
	if err := os.WriteFile(filepath.Join(w.work(), "new file.txt"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	list := ask("trees", nil)["result"].(map[string]any)["trees"].([]any)
	if len(list) != 1 || list[0].(map[string]any)["branch"] != "sy/"+card {
		t.Fatal(list)
	}
	one := ask("tree", map[string]any{"card": card})["result"].(map[string]any)
	if one["changed"] != 1.0 || one["dir"] != w.work() {
		t.Fatal(one)
	}
	if m := ask("tree", map[string]any{"card": "c_../../../x"}); m["code"] != "not_found" {
		t.Fatal(m)
	}
	if runs := ask("status", nil)["result"].(map[string]any)["runs"].([]any); len(runs) != 1 {
		t.Fatal(runs)
	}
	// Starting again would cut the run off.
	for _, op := range []string{"pause", "restart"} {
		if m := ask(op, nil); m["code"] != "too_busy" {
			t.Fatal(op, m)
		}
	}
}
