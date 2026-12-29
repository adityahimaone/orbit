package link

// The catalogue: which harnesses this computer has, and what each can be asked to run with.
// Orbit shows it as the choices of a task. Only names go to Orbit, never paths.

import (
	"context"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

// Harness is one program that is installed here.
type Harness struct {
	ID      string   `json:"id"`
	Version string   `json:"version,omitempty"`
	Models  []Model  `json:"models,omitempty"`
	Efforts []string `json:"efforts,omitempty"`
}

// Model is one that the harness names itself. Another one can still be typed in Orbit.
type Model struct {
	ID    string `json:"id"`
	Label string `json:"label,omitempty"`
}

const (
	catalogEvery = time.Hour
	catalogWait  = 20 * time.Second
	maxModels    = 80
)

var (
	// The words each harness takes for how hard it thinks, from its documentation.
	efforts = map[string][]string{
		"claude": {"low", "medium", "high", "xhigh", "max"},
		"agy":    {"low", "medium", "high", "xhigh", "max"},
		"cmd":    {"low", "medium", "high"},
		"dsh":    {"off", "low", "high", "max"},
	}
	// Claude Code has no command that lists its models. These are its documented short names.
	claudeModels = []Model{{ID: "opus"}, {ID: "sonnet"}, {ID: "haiku"}, {ID: "fable"}}
	// Where a harness lists its models, the words that ask for the list.
	listModels = map[string][]string{"agy": {"models"}, "cmd": {"--list-models"}}

	escapes = regexp.MustCompile(`\x1b\[[0-9;?]*[ -/]*[@-~]`)
	columns = regexp.MustCompile(`\s{2,}|\t`)
	listed  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/\[\]-]{2,59}$`)
	version = regexp.MustCompile(`\d+\.\d+(\.\d+)?([-+.][0-9A-Za-z.]+)?`)
)

// parseModels reads a list that was printed for people: one model on a line, perhaps with a
// label next to it, headings and spinners around them.
func parseModels(out string) []Model {
	var models []Model
	seen := map[string]bool{}
	for _, line := range strings.Split(escapes.ReplaceAllString(out, ""), "\n") {
		if i := strings.LastIndexByte(strings.TrimRight(line, "\r"), '\r'); i >= 0 {
			line = line[i+1:] // what a spinner overwrote
		}
		line = strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(line), "-*•> "))
		parts := columns.Split(line, 2)
		id := parts[0]
		// An id has a digit, a dash or a slash. A word like "Available" has none.
		if !listed.MatchString(id) || !strings.ContainsAny(id, "0123456789-/") || seen[id] || len(models) >= maxModels {
			continue
		}
		seen[id] = true
		m := Model{ID: id}
		if len(parts) == 2 {
			m.Label = cut(strings.TrimSpace(parts[1]), 80)
		}
		models = append(models, m)
	}
	return models
}

// ask runs a harness for a few words about itself.
func ask(ctx context.Context, bin string, strip []string, args ...string) string {
	ctx, cancel := context.WithTimeout(ctx, catalogWait)
	defer cancel()
	cmd := exec.CommandContext(ctx, bin, args...)
	cmd.Env = harnessEnv(bin, strip)
	group(cmd)
	cmd.Cancel = func() error { stop(cmd); return nil }
	cmd.WaitDelay = time.Second
	out := &tail{max: 64 * 1024}
	cmd.Stdout = out
	if cmd.Start() != nil {
		return ""
	}
	err := cmd.Wait()
	stop(cmd) // whatever it left behind
	if err != nil {
		return ""
	}
	return string(out.b)
}

// Catalog looks for the harnesses of this computer. It is asked again after an hour.
func (r *Runner) Catalog(ctx context.Context) []Harness {
	r.cat.Lock()
	defer r.cat.Unlock()
	if r.catalog != nil && time.Since(r.cataloged) < catalogEvery {
		return r.catalog
	}
	out := []Harness{}
	for _, id := range harnesses {
		bin := HarnessPath(id)
		if bin == "" {
			continue
		}
		h := Harness{ID: id, Version: version.FindString(ask(ctx, bin, r.strip, "--version")), Efforts: efforts[id]}
		if id == "claude" {
			h.Models = claudeModels
		} else if id == "dsh" {
			h.Models = dshModels()
		} else if args := listModels[id]; args != nil {
			h.Models = parseModels(ask(ctx, bin, r.strip, args...))
		}
		out = append(out, h)
	}
	if ctx.Err() == nil {
		r.catalog, r.cataloged = out, time.Now()
	}
	return out
}
