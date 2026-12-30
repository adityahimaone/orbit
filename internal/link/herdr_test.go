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
	"testing"
	"time"
)

func repoAt(t *testing.T, dir string) {
	t.Helper()
	for _, args := range [][]string{{"init", "-q"}, {"-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first", "--allow-empty"}} {
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatal(string(out), err)
		}
	}
}

// Only Claude Code in a shared folder is told, without its title or command, and the folder
// is left as it was.
func TestHerdr(t *testing.T) {
	shared, other := t.TempDir(), t.TempDir()
	repoAt(t, shared)
	repoAt(t, other)
	if err := os.WriteFile(filepath.Join(shared, "new.txt"), []byte("x\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	// Socket paths are short on some systems, shorter than a test's folder.
	dir, err := os.MkdirTemp("", "hc")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	sock := filepath.Join(dir, "s")
	t.Setenv("HC_SOCKET", sock)
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })

	term := func(id, cwd, app, state string) map[string]any {
		return map[string]any{"address": id, "cwd": cwd, "argv": []string{"secret-argv"}, "title": "secret-title", "turn": 1,
			"status": map[string]any{"app": app, "state": state, "msg": "secret-msg"}, "status_ms": 5000}
	}
	asked := make(chan string, 1)
	more := make(chan []byte, 8)
	go func() {
		c, err := l.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		line, _ := bufio.NewReader(c).ReadString('\n')
		asked <- line
		first := raw(map[string]any{"jsonrpc": "2.0", "id": 1, "result": map[string]any{"seq": 0, "terminals": []any{
			term("t1", shared, "claude-code", "working"),
			term("t2", other, "claude-code", "working"),
			term("t3", shared, "codex", "working"),
			term("box/t4", shared, "claude-code", "working"),
		}}})
		_, _ = c.Write(append(first, '\n'))
		for b := range more {
			_, _ = c.Write(append(b, '\n'))
		}
	}()

	r, err := NewRunner(Runs{Workspaces: []Workspace{{ID: "app", Path: shared, Harness: []string{"claude"}, Herdr: true}}}, t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(r.Close)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	said := make(chan string, 8)
	go r.Herdr(ctx, func(b []byte) error { said <- string(b); return nil })

	next := func() HerdrReport {
		t.Helper()
		select {
		case s := <-said:
			if strings.Contains(s, "secret") {
				t.Fatal("told more than it may:", s)
			}
			var rep HerdrReport
			if err := json.Unmarshal([]byte(s), &rep); err != nil {
				t.Fatal(err)
			}
			return rep
		case <-time.After(10 * time.Second):
			t.Fatal("nothing was said")
			return HerdrReport{}
		}
	}
	if got := <-asked; !strings.Contains(got, `"events.subscribe"`) {
		t.Fatal("asked", got)
	}
	rep := next()
	if rep.Herdr != "ok" || len(rep.Sessions) != 1 || rep.Sessions[0].ID != "t1" || rep.Sessions[0].Folder != "app" ||
		len(rep.Sessions[0].Files) != 0 || rep.Sessions[0].Since != 5 {
		t.Fatalf("%+v", rep)
	}
	staged, err := exec.Command("git", "-C", shared, "diff", "--cached", "--name-only").Output()
	if err != nil || len(staged) != 0 {
		t.Fatal("the folder was staged:", string(staged), err)
	}
	// What was uncommitted before the session was seen is not its work, until written again.
	if err := os.WriteFile(filepath.Join(shared, "made.txt"), []byte("y\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	more <- raw(map[string]any{"jsonrpc": "2.0", "method": "event", "params": map[string]any{"type": "status", "terminal": "t1",
		"data": map[string]any{"status": map[string]any{"app": "claude-code", "state": "blocked", "kind": "permission"}, "status_ms": 9000}}})
	if rep = next(); rep.Sessions[0].State != "blocked" || rep.Sessions[0].Kind != "permission" ||
		len(rep.Sessions[0].Files) != 1 || rep.Sessions[0].Files[0].Path != "made.txt" {
		t.Fatalf("%+v", rep)
	}
	if err := os.WriteFile(filepath.Join(shared, "new.txt"), []byte("x\nagain\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	more <- raw(map[string]any{"jsonrpc": "2.0", "method": "event", "params": map[string]any{"type": "status", "terminal": "t1",
		"data": map[string]any{"status": map[string]any{"app": "claude-code", "state": "done"}, "status_ms": 9500}}})
	if rep = next(); len(rep.Sessions[0].Files) != 2 {
		t.Fatalf("%+v", rep)
	}
	more <- raw(map[string]any{"jsonrpc": "2.0", "method": "event", "params": map[string]any{"type": "finished", "terminal": "t1", "data": map[string]any{}}})
	if rep = next(); len(rep.Sessions) != 0 {
		t.Fatalf("%+v", rep)
	}
	close(more)
	if rep = next(); rep.Herdr != "absent" {
		t.Fatalf("%+v", rep)
	}
}

func TestHerdrNotForOfficeFolders(t *testing.T) {
	w := Workspace{ID: "app", Path: t.TempDir(), Harness: []string{"claude"}, Permission: "default", Office: "local", Herdr: true}
	if w.check() == nil {
		t.Fatal("an office folder was shared")
	}
}
