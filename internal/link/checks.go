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
