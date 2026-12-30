//go:build unix

package link

import (
	"context"
	"encoding/base64"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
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
	first := runBranch(card, "r_aaaaaaaaaaa")
	if res["branch"] != first || out(t, dir, "log", "-1", "--format=%s", first) != "orbit: Add two" {
		t.Fatalf("approved %+v", res)
	}
	if out(t, dir, "show", "refs/orbit/run/"+card+"/r_aaaaaaaaaaa:app/main.txt") != "one\ntwo" {
		t.Fatal("the result of the run is not kept")
	}
	if files := out(t, dir, "ls-tree", "-r", "--name-only", first); strings.Contains(files, "orbit-attachments") || !strings.Contains(files, "app/copied.txt") {
		t.Fatalf("committed %q", files)
	}
	if strings.Count(out(t, dir, "worktree", "list"), "\n") != 0 {
		t.Fatal("the worktree is still there")
	}

	// The next run of the card goes on from the approved branch, on a branch of its own, and can
	// be thrown away without taking the approved one with it.
	s.ID, s.Files = "r_bbbbbbbbbbb", nil
	r.Start(s)
	if d := diffOf(until(t, r, s.ID)); !strings.Contains(d, "+two") {
		t.Fatalf("second diff %q", d)
	}
	if _, err := r.Review(context.Background(), "app", card, Verdict{Action: "discard"}); err != nil {
		t.Fatal(err)
	}
	if got := out(t, dir, "branch", "--list", "--format=%(refname:short)", "orbit/*/*", "sy/*"); got != first {
		t.Fatalf("branches left: %q", got)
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
	branch := runBranch(card, "r_aaaaaaaaaaa")
	if files := out(t, dir, "ls-tree", "-r", "--name-only", branch); files != "app/main.txt" || out(t, dir, "log", "-1", "--format=%s", branch) != "Two lines" {
		t.Fatalf("committed %q", files)
	}
	if _, err := r.Review(context.Background(), "app", card, Verdict{Action: "push"}); err == nil {
		t.Fatal("push must be off by default")
	}
	r.cfg.Workspaces[0].Push = true
	if res, err = r.Review(context.Background(), "app", card, Verdict{Action: "push"}); err != nil || res["pushed"] != true {
		t.Fatal(res, err)
	}
	if got := out(t, bare, "branch", "--list", "--format=%(refname:short)"); got != branch {
		t.Fatalf("remote has %q", got)
	}
}

// An office folder that says "local" and "push" may push to the office's own host.
func TestOfficePush(t *testing.T) {
	for name, c := range map[string]struct {
		remote, office, want string
	}{
		"local":       {"dev.fast-8.com", "local", ""},
		"not local":   {"dev.fast-8.com", "", "push_off"},
		"vault":       {"dev.fast-8.com-vaultwarden", "local", "push_off"},
		"other vault": {"bitwarden", "local", "push_off"},
	} {
		t.Run(name, func(t *testing.T) {
			fakeClaude(t, `echo two >> main.txt; printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"result":"ok"}'`)
			dir := repo(t)
			bare := filepath.Join(t.TempDir(), c.remote)
			_ = os.Mkdir(bare, 0o700)
			out(t, bare, "init", "-q", "--bare")
			out(t, dir, "remote", "add", "origin", bare)
			w := Workspace{ID: "app", Path: filepath.Join(dir, "app"), Harness: []string{"claude"}, Office: c.office, Push: true}
			r, _ := runner(t, Runs{Workspaces: []Workspace{w}})
			s := spec("r_aaaaaaaaaaa")
			s.Card = card
			r.Start(s)
			until(t, r, s.ID)
			res, err := r.Review(context.Background(), "app", card, Verdict{Action: "approve", Push: true})
			if err != nil {
				t.Fatal(err)
			}
			got := out(t, bare, "branch", "--list", "--format=%(refname:short)")
			if c.want == "" {
				if res["pushed"] != true || res["compare"] != "" || got != runBranch(card, "r_aaaaaaaaaaa") {
					t.Fatal(res, got)
				}
			} else if res["push_error"] != c.want || got != "" {
				t.Fatal(res, got)
			}
		})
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
	w, _, err := s.open(context.Background(), Workspace{ID: "orbit", Path: dir}, card, "")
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

func TestGoodBranch(t *testing.T) {
	for _, ok := range []string{"main", "173-improvement-button-ui", "feat/x", "fix/a.b"} {
		if !goodBranch(ok) {
			t.Error("refused", ok)
		}
	}
	for _, bad := range []string{"", "-x", "--upload-pack=x", "a..b", "a@{1}", "a b", "a//b", "a/", "x.lock", "../x"} {
		if goodBranch(bad) {
			t.Error("taken", bad)
		}
	}
}

func TestVeilKeepsCodeHere(t *testing.T) {
	var got []Event
	v := newVeil(filepath.Join(t.TempDir(), "x.log"))
	defer v.close()
	say := v.wrap(func(e Event) { got = append(got, e) })
	say(Event{Kind: "text", Text: "SECRET words"})
	say(Event{Kind: "tool", Tool: "Bash", Text: "grep SECRET file"})
	say(Event{Kind: "tool", Tool: "Edit", Text: "src/button.tsx"})
	say(Event{Kind: "plan", Steps: []Step{{Text: "change SECRET", State: "pending"}}})
	say(Event{Kind: "check", Tool: "go test", Text: "SECRET output"})
	say(Event{Kind: "diff", Text: "diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@ func SECRET()\n-SECRET old\n+SECR"})
	say(Event{Kind: "diff", Text: "ET new\n context SECRET\n--- SECRET\n"})
	all := string(raw(got))
	if strings.Contains(all, "SECR") {
		t.Fatal("code got out:", all)
	}
	for _, want := range []string{"src/button.tsx", "diff --git a/x.ts", `+++ b/x.ts`, `\n-\n`, "Step 1"} {
		if !strings.Contains(all, want) {
			t.Error("missing", want, all)
		}
	}
	end := veiled(Event{Kind: "done", OK: true, Text: "SECRET", Question: "SECRET?", Options: []string{"SECRET"}, Denied: []string{"rm SECRET"}})
	if strings.Contains(string(raw(end)), "SECRET") || end.Question == "" {
		t.Fatal(string(raw(end)))
	}
}

func TestWatchEndsASilentRun(t *testing.T) {
	var said []string
	var mu sync.Mutex
	ctx, stalled, _, done := watch(context.Background(), 100*time.Millisecond, func(e Event) { mu.Lock(); said = append(said, e.Code); mu.Unlock() })
	defer done()
	select {
	case <-ctx.Done():
	case <-time.After(5 * time.Second):
		t.Fatal("not ended")
	}
	mu.Lock()
	defer mu.Unlock()
	if !stalled() || !slices.Contains(said, "quiet") {
		t.Fatal(stalled(), said)
	}
}

func TestBranchesAndBase(t *testing.T) {
	dir := t.TempDir()
	g := git{}
	sh := func(args ...string) string {
		out, err := g.run(context.Background(), dir, append([]string{"-c", "user.name=t", "-c", "user.email=t@t"}, args...)...)
		if err != nil {
			t.Skip("git:", err)
		}
		return strings.TrimSpace(out)
	}
	sh("init", "-q", "-b", "main")
	sh("commit", "-q", "--allow-empty", "-m", "one")
	sh("branch", "other")
	sh("commit", "-q", "--allow-empty", "-m", "two")
	r := &Runner{cfg: Runs{Workspaces: []Workspace{{ID: "w", Path: dir}}}, trees: trees{dir: t.TempDir(), git: g}}
	out, err := r.Branches(context.Background(), "w", false)
	if err != nil || len(out["branches"].([]Branch)) != 2 || out["current"] != "main" {
		t.Fatal(out, err)
	}
	tr, _, err := r.trees.open(context.Background(), r.cfg.Workspaces[0], "c_AAAAAAAAAAA", "other")
	if err != nil || tr.Base != sh("rev-parse", "other") {
		t.Fatal(tr.Base, err)
	}
	if _, _, err := r.trees.open(context.Background(), r.cfg.Workspaces[0], "c_BBBBBBBBBBB", "missing"); err == nil {
		t.Fatal("a missing branch was taken")
	}
}

func TestAgentsFile(t *testing.T) {
	dir := t.TempDir()
	r := &Runner{cfg: Runs{Workspaces: []Workspace{{ID: "w", Path: dir}, {ID: "o", Path: dir, Office: "local"}}}}
	ctx := context.Background()
	got, err := r.Agents(ctx, "w", nil, "")
	if err != nil || got["exists"] != false {
		t.Fatal(got, err)
	}
	text := "rules\n"
	if _, err := r.Agents(ctx, "w", &text, "wrong"); err == nil {
		t.Fatal("wrote over a change")
	}
	if _, err := r.Agents(ctx, "w", &text, got["hash"].(string)); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, agentsName)); string(b) != text {
		t.Fatal(string(b))
	}
	if _, err := r.Agents(ctx, "o", nil, ""); err == nil {
		t.Fatal("office text was given out")
	}
	if p := withAgents("task", "dsh", dir, t.TempDir()); !strings.Contains(p, "rules") {
		t.Fatal(p)
	}
}

func TestOfficeFolderNeedsLocal(t *testing.T) {
	dir := t.TempDir()
	_ = os.Mkdir(filepath.Join(dir, ".git"), 0o700)
	_ = os.WriteFile(filepath.Join(dir, ".git", "config"), []byte("url = https://git.fast-8.example/a.git"), 0o600)
	w := Workspace{ID: "w", Path: dir, Harness: []string{"claude"}, Permission: "full"}
	if w.check() == nil {
		t.Fatal("office code taken without the flag")
	}
	w.Office = "local"
	if err := w.check(); err != nil {
		t.Fatal(err)
	}
	// The office's own host, as a real clone has it.
	_ = os.WriteFile(filepath.Join(dir, ".git", "config"), []byte("url = https://dev.fast-8.com:9874/x.git"), 0o600)
	if err := w.check(); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(dir, ".git", "config"), []byte("url = https://dev.fast-8.com:9874/vaultwarden.git"), 0o600)
	if w.check() == nil {
		t.Fatal("a vault was taken")
	}
	_ = os.WriteFile(filepath.Join(dir, ".git", "config"), []byte("url = https://git.fast-8.example/a.git"), 0o600)
	w.Ask = true
	if w.check() == nil {
		t.Fatal("ask sends commands out")
	}
}

func TestSetupRunsOnceInANewWorktree(t *testing.T) {
	dir := repo(t)
	s := trees{dir: t.TempDir(), git: git{}}
	w := Workspace{ID: "app", Path: dir, Setup: []string{"touch ready"}}
	card := "c_SSSSSSSSSSS"
	tr, _, err := s.open(context.Background(), w, card, "")
	if err != nil || !tr.Unready {
		t.Fatal(tr, err)
	}
	r := &Runner{trees: s}
	var said []Event
	say, beat := func(e Event) { said = append(said, e) }, func(Event) {}
	w.Setup = []string{"false"}
	if end, ok := r.setup(context.Background(), w, card, tr, say, beat); ok || end.Code != "setup_failed" {
		t.Fatal(end)
	}
	if again, _ := s.load("app", card); !again.Unready {
		t.Fatal("a failed setup was marked as done")
	}
	w.Setup = []string{"touch ready"}
	if _, ok := r.setup(context.Background(), w, card, tr, say, beat); !ok {
		t.Fatal(said)
	}
	if _, err := os.Stat(filepath.Join(tr.work(), "ready")); err != nil {
		t.Fatal(err)
	}
	if again, _, _ := s.open(context.Background(), w, card, ""); again.Unready {
		t.Fatal("it would run again")
	}
}

// A worktree that was left alone is taken away, and comes back as it was.
func TestWorktreeExpiresAndReturns(t *testing.T) {
	dir := repo(t)
	s := trees{dir: t.TempDir(), git: git{}}
	ctx := context.Background()
	w := Workspace{ID: "w", Path: dir, Setup: []string{"true"}}
	tr, _, err := s.open(ctx, w, card, "", "r_aaaaaaaaaaa")
	if err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(tr.Dir, "app", "new.txt"), []byte("new\n"), 0o600)
	_ = os.Remove(filepath.Join(tr.Dir, "app", "main.txt"))
	before, err := s.diff(ctx, tr)
	if err != nil {
		t.Fatal(err)
	}
	free := func(string) (func(), bool) { return func() {}, true }
	s.sweep(ctx, time.Now(), free)
	if _, err := os.Stat(tr.Dir); err != nil {
		t.Fatal("a fresh worktree was taken away")
	}
	s.sweep(ctx, time.Now().Add(treeKept+time.Hour), free)
	if _, err := os.Stat(tr.Dir); err == nil {
		t.Fatal("the old worktree is still there")
	}
	back, ok := s.load("w", card)
	if !ok {
		t.Fatal("it did not come back")
	}
	after, err := s.diff(ctx, back)
	if err != nil || after != before || !back.Unready {
		t.Fatalf("%v unready=%v\n%s\nwant\n%s", err, back.Unready, after, before)
	}
	// The next run works in the same folder, on a branch of its own.
	again, _, err := s.open(ctx, w, card, "", "r_bbbbbbbbbbb")
	if err != nil || again.Dir != tr.Dir || again.Branch != runBranch(card, "r_bbbbbbbbbbb") {
		t.Fatal(again, err)
	}
	if got := out(t, tr.Dir, "symbolic-ref", "--short", "HEAD"); got != again.Branch {
		t.Fatal(got)
	}
}
