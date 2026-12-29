package link

// Checks are the commands a folder names in link.json, like its tests. They run after the
// harness, where it worked. Orbit can not send one: it only shows what came out.

import (
	"context"
	"os/exec"
	"strings"
	"time"
)

const (
	maxChecks = 5
	checkWait = 10 * time.Minute
)

// setup prepares the new worktree of a card, so that a harness does not spend its time on it.
// A command that fails ends the run before any harness has touched the worktree.
func (r *Runner) setup(ctx context.Context, w Workspace, card string, t tree, say, beat func(Event)) (Event, bool) {
	// These are the owner's own commands and may be long and silent.
	beat(Event{Kind: "hold"})
	defer beat(Event{Kind: "answered"})
	for _, line := range w.Setup {
		say(Event{Kind: "tool", Tool: "setup", Text: cut(line, 200)})
		if done := check(ctx, t.work(), line, r.strip); !done.OK {
			return Event{Code: "setup_failed", Text: cut(line+"\n"+done.Text, 2000)}, false
		}
	}
	t.Unready = false
	if err := r.trees.save(w.ID, card, t); err != nil {
		return Event{Code: "worktree", Text: cut(err.Error(), 500)}, false
	}
	return Event{}, true
}

func check(ctx context.Context, dir, line string, strip []string) Event {
	e := Event{Kind: "check", Tool: cut(line, 200)}
	words := strings.Fields(line)
	if len(words) == 0 {
		return e
	}
	bin, err := exec.LookPath(words[0])
	if err != nil {
		e.Code = "not_installed"
		return e
	}
	ctx, cancel := context.WithTimeout(ctx, checkWait)
	defer cancel()
	// No shell reads the line, so nothing in it can start another command.
	cmd := exec.CommandContext(ctx, bin, words[1:]...)
	cmd.Dir = dir
	cmd.Env = harnessEnv(bin, strip)
	out := &tail{max: 6000}
	cmd.Stdout, cmd.Stderr = out, out
	group(cmd)
	cmd.Cancel = func() error { terminate(cmd); return nil }
	cmd.WaitDelay = stopAfter
	if err := cmd.Start(); err != nil {
		e.Code = "not_installed"
		return e
	}
	err = cmd.Wait()
	stop(cmd)
	e.OK = err == nil
	e.Text = strings.ToValidUTF8(string(out.b), "")
	return e
}
