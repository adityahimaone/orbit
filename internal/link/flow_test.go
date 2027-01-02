//go:build unix

package link

import (
	"bufio"
	"context"
	"encoding/json"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeHC is a core with just enough to hold a session: work is done in the folder of the
// terminal when the task arrives.
type fakeHC struct {
	mu    sync.Mutex
	home  string
	terms map[string]*hcTerm
	runs  []map[string]any
	sent  []string
	keys  []any
	doc   any
	// finish writes the answer and ends the turn at once; without it the session keeps working.
	finish bool
	work   func(cwd string)
}

func startHC(t *testing.T) *fakeHC {
	t.Helper()
	dir, err := os.MkdirTemp("", "hc")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	f := &fakeHC{home: dir, terms: map[string]*hcTerm{}, finish: true, work: func(cwd string) {
		_ = os.WriteFile(filepath.Join(cwd, "new.txt"), []byte("new\n"), 0o600)
	}}
	l, err := net.Listen("unix", filepath.Join(dir, "s"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = l.Close() })
	t.Setenv("HC_SOCKET", filepath.Join(dir, "s"))
	t.Setenv("CLAUDE_CONFIG_DIR", dir)
	t.Setenv("XDG_CONFIG_HOME", dir)
	poll := herdrPoll
	herdrPoll = 10 * time.Millisecond
	t.Cleanup(func() { herdrPoll = poll })
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go f.serve(c)
		}
	}()
	return f
}

func (f *fakeHC) serve(c net.Conn) {
	defer c.Close()
	line, err := bufio.NewReader(c).ReadBytes('\n')
	if err != nil {
		return
	}
	var q struct {
		Method string         `json:"method"`
		Params map[string]any `json:"params"`
	}
	_ = json.Unmarshal(line, &q)
	f.mu.Lock()
	defer f.mu.Unlock()
	at, _ := q.Params["terminal"].(string)
	term := f.terms[at]
	var res any = map[string]any{}
	switch q.Method {
	case "terminal.list":
		list := []*hcTerm{}
		for _, t := range f.terms {
			list = append(list, t)
		}
		res = map[string]any{"terminals": list}
	case "doc.get":
		res = map[string]any{"value": f.doc}
	case "terminal.run":
		f.runs = append(f.runs, q.Params)
		term = &hcTerm{Address: "t" + string(rune('0'+len(f.runs))), State: "live", Labels: map[string]string{}}
		for k, v := range q.Params["labels"].(map[string]any) {
			term.Labels[k] = v.(string)
		}
		f.terms[term.Address] = term
		f.turn(term, q.Params["cwd"].(string))
		res = term
	case "terminal.send":
		f.sent = append(f.sent, q.Params["text"].(string))
		f.turn(term, f.runs[len(f.runs)-1]["cwd"].(string))
	case "terminal.label":
		for k, v := range q.Params["labels"].(map[string]any) {
			term.Labels[k] = v.(string)
		}
	case "terminal.keys":
		f.keys = append(f.keys, q.Params["keys"])
	case "terminal.kill", "terminal.rm":
		delete(f.terms, at)
	case "terminal.get":
		if term == nil {
			_ = json.NewEncoder(c).Encode(map[string]any{"error": map[string]any{"message": "gone"}})
			return
		}
		res = term
	}
	_ = json.NewEncoder(c).Encode(map[string]any{"result": res})
}

func (f *fakeHC) turn(t *hcTerm, cwd string) {
	f.work(cwd)
	f.say(t, "tool_use", map[string]any{"type": "tool_use", "name": "Edit", "input": map[string]any{"file_path": "new.txt"}})
	f.state(t, "working", "", "")
	if f.finish {
		f.end(t)
	}
}

func (f *fakeHC) end(t *hcTerm) {
	f.say(t, "end_turn", map[string]any{"type": "text", "text": "All done"})
	t.Turn++
	f.state(t, "done", "", "")
}

func (f *fakeHC) state(t *hcTerm, state, kind, msg string) {
	_ = json.Unmarshal(raw(map[string]any{"status": map[string]any{"app": "claude-code", "state": state, "kind": kind, "msg": msg}}), t)
}

func (f *fakeHC) say(t *hcTerm, stop string, block map[string]any) {
	file := filepath.Join(f.home, "projects", "p", t.Labels[labelSess]+".jsonl")
	_ = os.MkdirAll(filepath.Dir(file), 0o700)
	out, err := os.OpenFile(file, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	defer out.Close()
	_, _ = out.Write(append(raw(map[string]any{"type": "assistant", "message": map[string]any{"id": randomHex(), "stop_reason": stop, "content": []any{block}, "usage": map[string]any{"input_tokens": 10, "output_tokens": 5}}}), '\n'))
}

func herdrCard(t *testing.T) (*Runner, string, Spec) {
	t.Helper()
	fakeClaude(t, "exit 1") // only its path counts
	dir := repo(t)
	r, _ := runner(t, Runs{Workspaces: []Workspace{{ID: "app", Path: dir, Harness: []string{"claude"}, Merge: true}}})
	s := spec("r_aaaaaaaaaaa")
	s.Card, s.Engine, s.Title = card, engineHerdr, "Add a file"
	return r, dir, s
}

func TestRunInHerdr(t *testing.T) {
	f := startHC(t)
	r, dir, s := herdrCard(t)
	f.doc = map[string]any{"spaces": []any{map[string]any{"id": "s7", "folder": dir}}}
	r.Start(s)
	got := until(t, r, s.ID)
	end := got[len(got)-1]
	if !end.OK || end.Usage == nil || end.Usage.Out != 10 || !strings.Contains(diffOf(got), "+new") {
		t.Fatalf("run %+v", got)
	}
	f.mu.Lock()
	ask := f.runs[0]
	labels := ask["labels"].(map[string]any)
	if labels["herdr.space"] != "s7" || labels[labelCard] != card || ask["cwd"] == dir {
		t.Fatalf("terminal %+v", ask)
	}
	argv := ask["argv"].([]any)
	if argv[len(argv)-2] != "--" {
		t.Fatalf("the task can be read as an option: %v", argv)
	}
	f.mu.Unlock()

	// A follow-up is typed into the session that is still open.
	s.ID, s.Resume, s.Prompt = "r_bbbbbbbbbbb", true, "And now the rest"
	r.Start(s)
	if got = until(t, r, s.ID); !got[len(got)-1].OK {
		t.Fatalf("follow-up %+v", got)
	}
	f.mu.Lock()
	if len(f.runs) != 1 || len(f.sent) != 1 || !strings.HasPrefix(f.sent[0], "And now the rest") {
		t.Fatalf("sent %v in %d terminals", f.sent, len(f.runs))
	}
	cwd := f.runs[0]["cwd"].(string)
	f.mu.Unlock()

	// What was changed in the terminal after the run is not kept unseen.
	_ = os.WriteFile(filepath.Join(cwd, "late.txt"), []byte("late\n"), 0o600)
	if _, err := r.Review(context.Background(), "app", card, Verdict{Action: "approve", Title: "x"}); errCode(err) != "changed_since" {
		t.Fatalf("approved late changes: %v", err)
	}
	r.Start(Spec{ID: "r_ccccccccccc", Workspace: "app", Harness: "claude", Card: card, Recheck: true})
	if got = until(t, r, "r_ccccccccccc"); !got[len(got)-1].OK || !strings.Contains(diffOf(got), "+late") {
		t.Fatalf("recheck %+v", got)
	}
	// Nor with the terminal closed.
	_ = os.WriteFile(filepath.Join(cwd, "later.txt"), []byte("later\n"), 0o600)
	herdrEnd(context.Background(), card)
	if _, err := r.Review(context.Background(), "app", card, Verdict{Action: "approve", Title: "x"}); errCode(err) != "changed_since" {
		t.Fatalf("approved late changes without a terminal: %v", err)
	}
	_ = os.Remove(filepath.Join(cwd, "later.txt"))
	if _, err := r.Review(context.Background(), "app", card, Verdict{Action: "approve", Title: "x"}); err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.terms) != 0 {
		t.Fatal("the terminal of an approved card is still open")
	}
}

func TestHerdrQuestionsAndStop(t *testing.T) {
	f := startHC(t)
	f.finish = false
	r, _, s := herdrCard(t)
	r.Start(s)
	wait := func(what func() bool) {
		t.Helper()
		for range 500 {
			if what() {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatal("waited for nothing")
	}
	kinds := func(kind string) (n int) {
		r.mu.Lock()
		defer r.mu.Unlock()
		for _, e := range r.runs[s.ID].events {
			if e.Kind == kind {
				n++
			}
		}
		return n
	}
	set := func(state, kind, msg string) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.state(f.terms["t1"], state, kind, msg)
	}
	wait(func() bool { f.mu.Lock(); defer f.mu.Unlock(); return len(f.terms) == 1 })
	set("blocked", "permission", "trust this folder")
	wait(func() bool { f.mu.Lock(); defer f.mu.Unlock(); return len(f.keys) == 1 })
	set("blocked", "permission", "approve Bash: ls")
	wait(func() bool { return kinds("ask") == 1 })
	set("working", "", "")
	wait(func() bool { return kinds("answered") == 1 })
	r.Stop(s.ID)
	got := until(t, r, s.ID)
	if got[len(got)-1].Code != "stopped" {
		t.Fatalf("end %+v", got[len(got)-1])
	}
	if _, ok := r.recall(s.ID); ok {
		t.Fatal("a stopped run is still remembered")
	}
}

func TestHerdrOutlivesOrbitLink(t *testing.T) {
	f := startHC(t)
	f.finish = false
	r, _, s := herdrCard(t)
	r.asker = []string{"orbit-link", "approve-prompt"}
	r.Start(s)
	for range 500 {
		if a, ok := r.recall(s.ID); ok && a.Offset > 0 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	before, _ := r.recall(s.ID)
	r.Close()
	again, err := NewRunner(r.cfg, r.dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(again.Close)
	// The same address and word answer again, for the session that still has them.
	again.asker = []string{"orbit-link", "approve-prompt"}
	again.Continue()
	for range 500 {
		again.mu.Lock()
		g := again.gates[s.ID]
		again.mu.Unlock()
		if g != nil {
			if g.url != "http://"+before.Gate || g.token != before.Token || before.Gate == "" {
				t.Fatalf("gate moved: %s", g.url)
			}
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	f.mu.Lock()
	f.end(f.terms["t1"])
	f.mu.Unlock()
	got := until(t, again, s.ID)
	tools, started := 0, 0
	for _, e := range got {
		switch e.Kind {
		case "tool":
			tools++
		case "started":
			started++
		}
	}
	if !got[len(got)-1].OK || tools != 1 || started != 1 || !strings.Contains(diffOf(got), "+new") || got[len(got)-1].Usage.Turns != 2 {
		t.Fatalf("after a new start: %+v", got)
	}
}

func TestHerdrAway(t *testing.T) {
	t.Setenv("HC_SOCKET", filepath.Join(t.TempDir(), "none"))
	fakeClaude(t, `echo hi > made.txt; printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"result":"ok"}'`)
	dir := repo(t)
	r, _ := runner(t, Runs{Workspaces: []Workspace{{ID: "app", Path: dir, Harness: []string{"claude"}}}})
	s := spec("r_aaaaaaaaaaa")
	s.Card, s.Engine = card, engineHerdr
	r.Start(s)
	got := until(t, r, s.ID)
	noted := false
	for _, e := range got {
		noted = noted || e.Code == "herdr_away"
	}
	if !got[len(got)-1].OK || !noted {
		t.Fatalf("without a core: %+v", got)
	}
}

func TestBranchesAndJoin(t *testing.T) {
	t.Setenv("HC_SOCKET", filepath.Join(t.TempDir(), "none"))
	// The task names the file and the line.
	fakeClaude(t, `set -- $(cat "$(dirname "$0")/stdin")
f="$1"; shift; echo "$*" > "$f"
printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"result":"ok"}'`)
	dir := repo(t)
	r, _ := runner(t, Runs{Parallel: 1, Workspaces: []Workspace{{ID: "app", Path: dir, Harness: []string{"claude"}, Merge: true}}})
	n := 0
	run := func(s Spec, prompt string) []Event {
		t.Helper()
		n++
		base := spec("r_aaaaaaaaaa" + string(rune('a'+n)))
		s.ID, s.Workspace, s.Harness, s.Session, s.Prompt = base.ID, base.Workspace, base.Harness, base.Session, prompt
		r.Start(s)
		got := until(t, r, s.ID)
		if !got[len(got)-1].OK {
			t.Fatalf("run %+v", got)
		}
		return got
	}
	review := func(card string, v Verdict) (map[string]any, string) {
		v.Title = "x"
		res, err := r.Review(context.Background(), "app", card, v)
		return res, errCode(err)
	}
	git := func(args ...string) {
		t.Helper()
		c := exec.Command("git", args...)
		c.Dir = dir
		if b, err := c.CombinedOutput(); err != nil {
			t.Fatal(string(b))
		}
	}

	// A new branch, then the same one gone on with from another card.
	const two, whole, one, other = "c_bbbbbbbbbbb", "c_ccccccccccc", "c_ddddddddddd", "c_eeeeeeeeeee"
	run(Spec{Card: card, Branch: "feature/a"}, "a.txt one")
	if res, code := review(card, Verdict{Action: "approve"}); code != "" || res["branch"] != "feature/a" {
		t.Fatalf("new branch %v %s", res, code)
	}
	if d := diffOf(run(Spec{Card: two, Branch: "feature/a"}, "b.txt two")); strings.Contains(d, "a.txt") {
		t.Fatalf("does not start from the branch: %s", d)
	}
	if res, code := review(two, Verdict{Action: "approve"}); code != "" || res["branch"] != "feature/a" {
		t.Fatalf("existing branch %v %s", res, code)
	}
	if files := out(t, dir, "ls-tree", "-r", "--name-only", "feature/a"); !strings.Contains(files, "a.txt\n") || !strings.Contains(files, "b.txt") {
		t.Fatalf("on the branch: %s", files)
	}

	// Into a branch that is not checked out: the folder stays as it is.
	git("branch", "develop")
	if res, code := review(two, Verdict{Action: "merge", Into: "develop"}); code != "" || res["into"] != "develop" {
		t.Fatalf("merge %v %s", res, code)
	}
	if _, err := os.Stat(filepath.Join(dir, "b.txt")); err == nil || out(t, dir, "show", "develop:b.txt") != "two" {
		t.Fatal("the wrong branch got the work")
	}

	// Work never lands on the main branch, or on one that is open, without a merge.
	git("branch", "open")
	git("worktree", "add", "-q", filepath.Join(t.TempDir(), "w"), "open")
	for _, name := range []string{"main", "open"} {
		c := "c_" + strings.Repeat(name[:1], 11)
		run(Spec{Card: c, Branch: name}, "m.txt m")
		if res, code := review(c, Verdict{Action: "approve"}); code != "" || !strings.HasPrefix(res["branch"].(string), "orbit/") {
			t.Fatalf("%s %v %s", name, res, code)
		}
	}
	if _, code := review("c_ooooooooooo", Verdict{Action: "merge", Into: "open"}); code != "merge_elsewhere" {
		t.Fatalf("merged into an open branch: %q", code)
	}

	// Two parts of one card that touch the same file: the second is refused, brought up to
	// date, and joined.
	run(Spec{Card: one, Parent: whole}, "p.txt first")
	run(Spec{Card: other, Parent: whole}, "p.txt second")
	if _, code := review(one, Verdict{Action: "join", Parent: whole}); code != "" {
		t.Fatal(code)
	}
	if _, code := review(one, Verdict{Action: "join", Parent: whole}); code != "" {
		t.Fatal("joining twice is not one join: " + code)
	}
	if _, code := review(other, Verdict{Action: "join", Parent: whole}); code != "merge_conflict" {
		t.Fatalf("conflict: %q", code)
	}
	run(Spec{Card: other, Parent: whole, Update: true}, "p.txt both")
	if _, code := review(other, Verdict{Action: "join", Parent: whole}); code != "" {
		t.Fatal(code)
	}
	if d := diffOf(run(Spec{Card: whole, Branch: "feature/whole", Recheck: true}, "")); !strings.Contains(d, "+both") {
		t.Fatalf("the whole: %s", d)
	}
	res, code := review(whole, Verdict{Action: "approve"})
	if got := out(t, dir, "log", "-1", "--format=%s", "feature/whole"); got != "orbit: x" {
		t.Fatalf("named %q", got)
	}
	if code != "" || out(t, dir, "show", res["branch"].(string)+":p.txt") != "both" {
		t.Fatalf("approve the whole %v %s", res, code)
	}

	// A conflict that was left unsettled is neither joined nor approved.
	const left, torn = "c_fffffffffff", "c_ggggggggggg"
	run(Spec{Card: left, Parent: torn}, "c.txt <<<<<<< HEAD")
	if _, code := review(left, Verdict{Action: "join", Parent: torn}); code != "conflict_marks" {
		t.Fatalf("joined marks: %s", code)
	}
	if _, code := review(left, Verdict{Action: "approve"}); code != "conflict_marks" {
		t.Fatalf("approved marks: %s", code)
	}

	// A card that no longer fits gets the other branch, marks and all, and settles it.
	const late = "c_hhhhhhhhhhh"
	git("branch", "feature/into")
	run(Spec{Card: late}, "d.txt mine")
	if _, code := review(late, Verdict{Action: "approve"}); code != "" {
		t.Fatal(code)
	}
	git("checkout", "-q", "feature/into")
	_ = os.WriteFile(filepath.Join(dir, "d.txt"), []byte("theirs\n"), 0o600)
	git("add", "d.txt")
	git("commit", "-qm", "theirs")
	git("checkout", "-q", "-")
	if _, code := review(late, Verdict{Action: "merge", Into: "feature/into"}); code != "merge_conflict" {
		t.Fatalf("no conflict: %s", code)
	}
	run(Spec{Card: late, Update: true, Settle: true, Into: "feature/into"}, "d.txt both")
	if _, code := review(late, Verdict{Action: "approve"}); code != "" {
		t.Fatal(code)
	}
	if res, code := review(late, Verdict{Action: "merge", Into: "feature/into"}); code != "" {
		t.Fatalf("still conflicts: %v %s", res, code)
	}
	if got := out(t, dir, "show", "feature/into:d.txt"); !strings.Contains(got, "both") {
		t.Fatalf("settled to %q", got)
	}
}

func TestPermissionHook(t *testing.T) {
	r, _ := runner(t, Runs{Workspaces: []Workspace{{ID: "app", Path: t.TempDir(), Harness: []string{"claude"}}}})
	asked := make(chan string, 2)
	g, err := r.openGate(context.Background(), "r_aaaaaaaaaaa", true, func(e Event) {
		if e.Kind == "ask" {
			asked <- e.Ask
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer r.closeGate("r_aaaaaaaaaaa", g)
	t.Setenv(askEnv, g.url)
	t.Setenv(tokenEnv, g.token)
	for _, yes := range []bool{true, false} {
		go func() {
			r.Answer("r_aaaaaaaaaaa", <-asked, map[bool]string{true: "once", false: "deny"}[yes])
		}()
		var b strings.Builder
		if err := PermissionHook(context.Background(), strings.NewReader(`{"tool_name":"Bash","tool_input":{"command":"ls"}}`), &b); err != nil {
			t.Fatal(err)
		}
		if strings.Contains(b.String(), `"behavior":"allow"`) != yes || !strings.Contains(b.String(), "PermissionRequest") {
			t.Fatalf("%v: %s", yes, b.String())
		}
	}
	// Nobody to ask: the dialog in the terminal decides.
	t.Setenv(askEnv, "http://127.0.0.1:1/ask")
	var b strings.Builder
	if err := PermissionHook(context.Background(), strings.NewReader(`{"tool_name":"Bash","tool_input":{}}`), &b); err != nil || b.Len() != 0 {
		t.Fatalf("%v %s", err, b.String())
	}
}

func TestConflictMarksAreNotKept(t *testing.T) {
	added := "+<<<<<<< HEAD\n+a\n+=======\n+b\n+>>>>>>> other"
	if !markRe.MatchString(added) || markRe.MatchString("+Title\n+=======\n <<<<<<< kept") {
		t.Fatal("marks read wrong")
	}
}

// What the server sends has to arrive in the run.
func TestRunMessageKeepsInto(t *testing.T) {
	var m call
	if err := json.Unmarshal([]byte(`{"type":"run","id":"r_1","update":true,"settle":true,"into":"develop"}`), &m); err != nil {
		t.Fatal(err)
	}
	if s := m.run(); s.Into != "develop" || !s.Settle || !s.Update {
		t.Fatalf("%+v", s)
	}
}
