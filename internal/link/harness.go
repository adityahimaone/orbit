package link

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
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
	if p, err := exec.LookPath(name); err == nil {
		return p
	}
	home, _ := os.UserHomeDir()
	dirs := []string{filepath.Join(home, ".local", "bin"), filepath.Join(home, ".claude", "local"), "/opt/homebrew/bin", "/usr/local/bin"}
	nvm, _ := filepath.Glob(filepath.Join(home, ".nvm", "versions", "node", "*", "bin"))
	sort.Sort(sort.Reverse(sort.StringSlice(nvm)))
	dirs = append(dirs, nvm...)
	files := []string{name}
	if runtime.GOOS == "windows" {
		dirs = append(dirs, filepath.Join(os.Getenv("APPDATA"), "npm"))
		files = []string{name + ".exe", name + ".cmd"}
	}
	for _, d := range dirs {
		for _, f := range files {
			p := filepath.Join(d, f)
			if st, err := os.Stat(p); err == nil && !st.IsDir() {
				return p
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

var claudeModes = map[string]string{"default": "default", "accept-edits": "acceptEdits", "plan": "plan", "full": "bypassPermissions"}

// claudeArgs holds only words from this file and values that were checked. The task goes in on
// standard input, so that it can never be read as an option.
func claudeArgs(w Workspace, s Spec) []string {
	args := []string{"-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--permission-mode", claudeModes[w.Permission]}
	if s.Resume {
		args = append(args, "--resume", s.Session)
	} else {
		args = append(args, "--session-id", s.Session)
	}
	if s.Model != "" {
		args = append(args, "--model", s.Model)
	}
	return args
}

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
type tail struct{ b []byte }

func (t *tail) Write(p []byte) (int, error) {
	t.b = append(t.b, p...)
	if len(t.b) > 2000 {
		t.b = t.b[len(t.b)-2000:]
	}
	return len(p), nil
}

// execute runs a harness to its end and says how it went.
func execute(ctx context.Context, w Workspace, s Spec, strip []string, emit func(Event)) Event {
	bin := HarnessPath(s.Harness)
	if bin == "" {
		return Event{Code: "not_installed"}
	}
	cmd := exec.CommandContext(ctx, bin, claudeArgs(w, s)...)
	cmd.Dir = w.Path
	cmd.Env = harnessEnv(bin, strip)
	cmd.Stdin = strings.NewReader(s.Prompt)
	read := &claudeReader{emit: emit}
	out, complaints := &lines{fn: read.line}, &tail{}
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

	end := read.end
	var exit *exec.ExitError
	switch {
	case read.seen && !end.OK:
	case read.seen && (err == nil || errors.Is(err, exec.ErrWaitDelay)):
	case errors.As(err, &exit) || err != nil:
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

// claudeReader reads the stream-json of Claude Code. Kinds it does not know are skipped.
type claudeReader struct {
	emit    func(Event)
	end     Event
	seen    bool
	refused bool // not signed in
}

type claudeLine struct {
	Type    string  `json:"type"`
	Parent  *string `json:"parent_tool_use_id"` // set for the work of a helper agent
	Session string  `json:"session_id"`
	Error   string  `json:"error"`
	Event   struct {
		Type  string `json:"type"`
		Delta struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"delta"`
		Block struct {
			Type string `json:"type"`
		} `json:"content_block"`
	} `json:"event"`
	Message struct {
		Content json.RawMessage `json:"content"`
	} `json:"message"`
	IsError bool   `json:"is_error"`
	Result  string `json:"result"`
	Subtype string `json:"subtype"`
	Denials []struct {
		Tool  string         `json:"tool_name"`
		Input map[string]any `json:"tool_input"`
	} `json:"permission_denials"`
}

func (r *claudeReader) line(b []byte) {
	var m claudeLine
	if json.Unmarshal(bytes.TrimSpace(b), &m) != nil {
		return
	}
	switch m.Type {
	case "stream_event":
		if m.Parent != nil {
			return
		}
		if m.Event.Type == "content_block_delta" && m.Event.Delta.Type == "text_delta" {
			r.emit(Event{Kind: "text", Text: m.Event.Delta.Text})
		}
		if m.Event.Type == "content_block_start" && m.Event.Block.Type == "text" {
			r.emit(Event{Kind: "text", Text: "\n"})
		}
	case "assistant":
		if m.Error == "authentication_failed" {
			r.refused = true
		}
		var blocks []struct {
			Type  string         `json:"type"`
			Name  string         `json:"name"`
			Input map[string]any `json:"input"`
		}
		if json.Unmarshal(m.Message.Content, &blocks) != nil {
			return
		}
		for _, c := range blocks {
			if c.Type == "tool_use" {
				r.emit(Event{Kind: "tool", Tool: c.Name, Text: about(c.Input)})
			}
		}
	case "result":
		r.seen = true
		r.end = Event{OK: !m.IsError, Session: m.Session, Text: cut(m.Result, 8000)}
		switch {
		case !m.IsError:
		case r.refused:
			r.end.Code = "auth"
		case m.Subtype == "error_max_turns":
			r.end.Code = "max_turns"
		default:
			r.end.Code = "failed"
		}
		for _, d := range m.Denials {
			if len(r.end.Denied) < 20 {
				r.end.Denied = append(r.end.Denied, strings.TrimSpace(d.Tool+" "+about(d.Input)))
			}
		}
	}
}

// about is the one line that says what a tool was used on.
func about(input map[string]any) string {
	for _, k := range []string{"command", "file_path", "path", "pattern", "url", "query", "description"} {
		if v, ok := input[k].(string); ok && v != "" {
			return cut(v, 300)
		}
	}
	return ""
}

func cut(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return strings.ToValidUTF8(s[:max], "") + "…"
}
