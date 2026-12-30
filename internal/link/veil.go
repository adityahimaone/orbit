package link

// The veil of an office folder. Everything a harness says is written to a file on this
// computer, and only states, names of tools and files, and counts go on to Orbit.

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
)

// The words Orbit shows where the harness's own would be.
const (
	veiledQuestion = "The agent has a question. It is in the run log on the computer that ran it."
	veiledStep     = "Step %d"
)

// A file name, and nothing else: no spaces, quotes or shell words.
var pathOnly = regexp.MustCompile(`^[A-Za-z0-9_@.][A-Za-z0-9_@./\[\]()-]{0,200}$`)

type veil struct {
	mu   sync.Mutex
	log  *os.File
	diff bool // inside a hunk, where a line starting with + or - is code
	mid  bool // the last piece of the diff ended inside a line
	head string
}

// localLog is where the whole output of a card's runs is kept on this computer.
func (r *Runner) localLog(workspace string, s Spec) string {
	name := s.Card
	if name == "" {
		name = s.ID
	}
	return filepath.Join(filepath.Dir(r.dir), "local", workspace, name+".log")
}

func newVeil(file string) *veil {
	v := &veil{}
	err := os.MkdirAll(filepath.Dir(file), 0o700)
	if err == nil {
		v.log, err = os.OpenFile(file, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	}
	if err != nil {
		slog.Warn("could not keep the log of an office run", "error", err)
	}
	return v
}

func (v *veil) close() {
	if v.log != nil {
		v.log.Close()
	}
}

func (v *veil) keep(e Event) {
	if v.log == nil {
		return
	}
	switch e.Kind {
	case "text", "diff":
		_, _ = v.log.WriteString(e.Text)
	default:
		if b, err := json.Marshal(e); err == nil {
			fmt.Fprintf(v.log, "\n%s\n", b)
		}
	}
}

func (v *veil) wrap(say func(Event)) func(Event) {
	return func(e Event) {
		v.mu.Lock()
		defer v.mu.Unlock()
		v.keep(e)
		switch e.Kind {
		case "text":
			return
		case "tool":
			if !pathOnly.MatchString(e.Text) || !strings.ContainsAny(e.Text, "./") || strings.Contains(e.Text, "..") {
				e.Text = ""
			}
		case "plan":
			steps := make([]Step, len(e.Steps))
			for i, s := range e.Steps {
				steps[i] = Step{Text: fmt.Sprintf(veiledStep, i+1), State: s.State}
			}
			e.Steps, e.Text = steps, ""
		case "check", "note":
			e.Text = ""
		case "diff":
			e.Text = v.bare(e.Text)
		}
		say(e)
	}
}

// bare keeps of a diff which files changed and by how many lines, and none of the lines.
// It takes the diff in pieces, and holds back a line that is not whole yet.
func (v *veil) bare(piece string) string {
	text := v.head + piece
	cut := strings.LastIndexByte(text, '\n') + 1
	text, v.head = text[:cut], text[cut:]
	var out strings.Builder
	for _, line := range strings.SplitAfter(text, "\n") {
		if line == "" {
			continue
		}
		switch {
		case strings.HasPrefix(line, "diff --git "):
			v.diff = false
			out.WriteString(line)
		case line == diffCut || strings.HasPrefix(line, diffOmitted):
			out.WriteString(line)
		case strings.HasPrefix(line, "@@"):
			v.diff = true
			out.WriteString("@@ @@\n")
		case v.diff:
			if line[0] == '+' || line[0] == '-' {
				out.WriteString(line[:1] + "\n")
			}
		case strings.HasPrefix(line, "+++ ") || strings.HasPrefix(line, "--- ") || strings.HasPrefix(line, "new file mode") || strings.HasPrefix(line, "deleted file mode"):
			out.WriteString(line)
		}
	}
	return out.String()
}

// veiled is the last event of an office run without the harness's words.
func veiled(e Event) Event {
	out := Event{Kind: e.Kind, OK: e.OK, Code: e.Code, Session: e.Session, Usage: e.Usage}
	if e.Question != "" {
		out.Question, out.Text = veiledQuestion, ""
	}
	return out
}
