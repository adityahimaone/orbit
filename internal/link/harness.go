package link

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

// stopAfter is how long a harness has to end by itself before it is killed.
const stopAfter = 5 * time.Second

// HarnessPath finds the program of a harness. A service started at login has a short PATH, so
// the usual install places are looked at too.
func HarnessPath(name string) string {
	if !slices.Contains(harnesses, name) {
		return ""
	}
	names := []string{name}
	if name == "cmd" {
		// Command Code. On Windows "cmd" is the system's own shell, which must never be started.
		names = []string{"cmd", "command-code"}
		if runtime.GOOS == "windows" {
			names = []string{"cmdc", "command-code"}
		}
	}
	for _, n := range names {
		// A terminal app puts stand-ins of its own on the PATH, which only work inside it.
		if p, err := exec.LookPath(n); err == nil && !strings.Contains(strings.ToLower(p), "cmux") {
			return p
		}
	}
	home, _ := os.UserHomeDir()
	dirs := []string{filepath.Join(home, ".local", "bin"), filepath.Join(home, ".claude", "local"), "/opt/homebrew/bin", "/usr/local/bin"}
	nvm, _ := filepath.Glob(filepath.Join(home, ".nvm", "versions", "node", "*", "bin"))
	sort.Sort(sort.Reverse(sort.StringSlice(nvm)))
	dirs = append(dirs, nvm...)
	if runtime.GOOS == "windows" {
		dirs = append(dirs, filepath.Join(os.Getenv("APPDATA"), "npm"))
	}
	for _, d := range dirs {
		for _, n := range names {
			files := []string{n}
			if runtime.GOOS == "windows" {
				files = []string{n + ".exe", n + ".cmd"}
			}
			for _, f := range files {
				p := filepath.Join(d, f)
				if st, err := os.Stat(p); err == nil && !st.IsDir() {
					return p
				}
			}
		}
	}
	return ""
}

// harnessEnv is this program's environment without what belongs to Orbit and to shared
// servers. The folder of the program is on PATH, where node often is too.
func harnessEnv(bin string, strip []string) []string {
	var out []string
	path := filepath.Dir(bin)
	for _, kv := range os.Environ() {
		k, v, _ := strings.Cut(kv, "=")
		up := strings.ToUpper(k)
		if up == "PATH" {
			path += string(os.PathListSeparator) + v
			continue
		}
		if strings.HasPrefix(up, "ORBIT_") || strings.HasPrefix(up, "CF_ACCESS_") || slices.Contains(strip, k) {
			continue
		}
		out = append(out, kv)
	}
	return append(out, "PATH="+path)
}

// The words each harness takes for what a folder allows.
var (
	claudeModes = map[string]string{"default": "default", "accept-edits": "acceptEdits", "plan": "plan", "full": "bypassPermissions"}
	// Antigravity asks by default, and in a headless run what it asks is refused.
	agyModes = map[string][]string{"default": nil, "accept-edits": {"--mode", "accept-edits"}, "plan": {"--mode", "plan"}, "full": {"--dangerously-skip-permissions"}}
	cmdModes = map[string][]string{"default": {"--permission-mode", "default"}, "accept-edits": {"--permission-mode", "accept-edits"}, "plan": {"--permission-mode", "plan"}, "full": {"--yolo"}}
	// dsh has no one to ask in a headless run, so asking is refusing.
	dshModes = map[string][]string{
		"default": {"read-only", "--approval-policy", "ask"}, "plan": {"read-only", "--approval-policy", "ask"},
		"accept-edits": {"workspace-write", "--approval-policy", "ask"}, "full": {"danger-full-access"},
	}
)

// arguments holds only words from this file and values that were checked. The task goes in on
// standard input, so that it can never be read as an option.
func arguments(w Workspace, s Spec) []string {
	switch s.Harness {
	case "cmd":
		// --trust: the owner listed this folder. Without it a new worktree stops at a question.
		args := append([]string{"-p", "--skip-onboarding", "--trust", "--output-format", "json"}, cmdModes[w.Permission]...)
		if s.Resume {
			args = append(args, "--resume", s.Session)
		}
		if s.Turns > 0 {
			args = append(args, "--max-turns", strconv.Itoa(s.Turns))
		}
		return append(args, choice(s)...)
	case "agy":
		// The task is one line of JSON on standard input. A prompt given with -p would be dropped.
		args := append([]string{"--output-format", "stream-json", "--input-format", "stream-json"}, agyModes[w.Permission]...)
		if s.Resume {
			args = append(args, "--conversation", s.Session)
		}
		return append(args, choice(s)...)
	case "dsh":
		args := append([]string{"--profile", "headless", "--json", "--permission-mode"}, dshModes[w.Permission]...)
		if s.Resume {
			args = append(args, "--session-id", s.Session)
		}
		return append(args, "-")
	}
	args := []string{"-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--permission-mode", claudeModes[w.Permission]}
	if s.Resume {
		args = append(args, "--resume", s.Session)
	} else {
		args = append(args, "--session-id", s.Session)
	}
	if s.Turns > 0 {
		args = append(args, "--max-turns", strconv.Itoa(s.Turns))
	}
	if s.Budget > 0 {
		args = append(args, "--max-budget-usd", strconv.FormatFloat(s.Budget, 'f', 2, 64))
	}
	return append(args, choice(s)...)
}

// withExtra puts the options of a run's tool server among a harness's arguments. dsh takes
// its own options only before the first one that its headless profile reads, so they follow
// "--profile headless".
func withExtra(harness string, args, extra []string) []string {
	if harness == "dsh" && len(extra) > 0 {
		return slices.Concat(args[:2], extra, args[2:])
	}
	return append(args, extra...)
}

// choice is the model and the effort that were picked, for a harness that takes them as options.
func choice(s Spec) (args []string) {
	if s.Model != "" {
		args = append(args, "--model", s.Model)
	}
	if s.Effort != "" {
		args = append(args, "--effort", s.Effort)
	}
	return args
}

// dshEnv says which model DeepSeek Harness uses. It takes this from the environment.
func dshEnv(s Spec) (env []string) {
	if s.Model != "" {
		if provider, model, ok := strings.Cut(s.Model, "/"); ok {
			env = append(env, "DSH_PROVIDER="+provider, "DSH_MODEL="+model)
		} else {
			env = append(env, "DSH_MODEL="+s.Model)
		}
	}
	if s.Effort != "" {
		env = append(env, "DSH_REASONING_EFFORT="+s.Effort)
	}
	return env
}

// input is what a harness reads on standard input.
func input(s Spec) string {
	if s.Harness != "agy" {
		return s.Prompt
	}
	return string(raw(map[string]any{"event": "user", "message": map[string]any{"content": s.Prompt}})) + "\n"
}

// exitCodes of Command Code, from its documentation.
var exitCodes = map[int]string{3: "auth", 5: "rate_limit", 8: "max_turns", 10: "credits", 130: "interrupted"}

// lines calls fn for every whole line written to it.
type lines struct {
	buf []byte
	fn  func([]byte)
}

const maxLine = 8 << 20

func (l *lines) Write(p []byte) (int, error) {
	l.buf = append(l.buf, p...)
	for {
		i := bytes.IndexByte(l.buf, '\n')
		if i < 0 {
			break
		}
		l.fn(l.buf[:i])
		l.buf = l.buf[i+1:]
	}
	if len(l.buf) > maxLine {
		l.buf = nil
	}
	return len(p), nil
}

// tail keeps the end of what a harness complains about.
type tail struct {
	b   []byte
	max int // 2000 when not set
}

func (t *tail) Write(p []byte) (int, error) {
	t.b = append(t.b, p...)
	max := t.max
	if max == 0 {
		max = 2000
	}
	if len(t.b) > max {
		t.b = t.b[len(t.b)-max:]
	}
	return len(p), nil
}

// execute runs a harness in dir to its end and says how it went.
func execute(ctx context.Context, dir string, w Workspace, s Spec, strip []string, emit func(Event), extra ...string) Event {
	bin := HarnessPath(s.Harness)
	if bin == "" {
		return Event{Code: "not_installed"}
	}
	args := arguments(w, s)
	args = withExtra(s.Harness, args, extra)
	cmd := exec.CommandContext(ctx, bin, args...)
	cmd.Dir = dir
	cmd.Env = harnessEnv(bin, strip)
	if s.Harness == "dsh" {
		cmd.Env = append(cmd.Env, dshEnv(s)...)
	}
	env, _ := ctx.Value(envKey{}).([]string)
	cmd.Env = append(cmd.Env, env...)
	if len(extra) > 0 && s.Harness == "claude" {
		// Claude Code must wait as long as the owner has to answer.
		cmd.Env = append(cmd.Env, "MCP_TOOL_TIMEOUT="+strconv.FormatInt((askWait+2*time.Minute).Milliseconds(), 10))
	}
	cmd.Stdin = strings.NewReader(input(s))
	var read reader = &claudeReader{emit: emit}
	switch s.Harness {
	case "cmd":
		read = &cmdReader{emit: emit}
	case "dsh":
		read = &dshReader{emit: emit}
	case "agy":
		read = &agyReader{emit: emit}
	}
	heard, _ := ctx.Value(heardKey{}).(func())
	out, complaints := &lines{fn: func(b []byte) {
		// Any line shows that the harness is alive, also one that says nothing to Orbit.
		if heard != nil && len(b) > 0 {
			heard()
		}
		read.line(b)
	}}, &tail{}
	cmd.Stdout, cmd.Stderr = out, complaints
	group(cmd)
	// Ask first, then kill. WaitDelay also covers a helper that keeps the output open.
	cmd.Cancel = func() error { terminate(cmd); return nil }
	cmd.WaitDelay = stopAfter
	if err := cmd.Start(); err != nil {
		return Event{Code: "not_installed"}
	}
	err := cmd.Wait()
	stop(cmd) // whatever it left behind
	out.Write([]byte("\n"))

	end, seen := read.result()
	var exit *exec.ExitError
	if errors.As(err, &exit) && s.Harness == "cmd" && exitCodes[exit.ExitCode()] != "" {
		end.OK, end.Code = false, exitCodes[exit.ExitCode()]
	}
	switch {
	case seen && !end.OK:
	case seen && (err == nil || errors.Is(err, exec.ErrWaitDelay)):
	case err != nil:
		end.OK = false
		if end.Code == "" {
			end.Code = "failed"
		}
		if end.Text == "" {
			end.Text = strings.TrimSpace(string(complaints.b))
		}
	default:
		end = Event{Code: "no_result", Text: strings.TrimSpace(string(complaints.b))}
	}
	return end
}
