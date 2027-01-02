package link

// Runs: Orbit asks this computer to let a coding harness work on a task. Orbit names a folder
// and a harness from link.json and gives the words of the task. It never gives a command, a
// path or an argument, and it can not raise what a folder allows.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// Runs is the part of link.json that switches runs on.
type Runs struct {
	// Parallel is how many harnesses may work at once, 2 by default. More wait in a queue.
	Parallel int `json:"parallel,omitempty"`
	// Minutes ends a run that takes longer, 60 by default.
	Minutes int `json:"minutes,omitempty"`
	// Idle ends a run that says nothing for this many minutes, 15 by default.
	Idle       int         `json:"idle,omitempty"`
	Workspaces []Workspace `json:"workspaces"`
}

// Workspace is one folder that a harness may work in.
type Workspace struct {
	ID      string   `json:"id"`
	Path    string   `json:"path"`
	Harness []string `json:"harness"`
	// Permission is what the harness may do without asking: "default" (nothing that needs a
	// yes), "accept-edits", "plan" or "full".
	Permission string `json:"permission,omitempty"`
	// Checks run after the harness, such as "go test ./...". Words only, no shell.
	Checks []string `json:"checks,omitempty"`
	// Setup runs once in the new worktree of a card, before the harness, such as
	// "yarn install --frozen-lockfile". Words only, no shell.
	Setup []string `json:"setup,omitempty"`
	// Push lets an approved branch of a card be pushed to "origin".
	Push bool `json:"push,omitempty"`
	// Merge lets an approved branch be merged into what the folder has checked out, or applied
	// to its files.
	Merge bool `json:"merge,omitempty"`
	// Ask lets Claude Code ask the owner in Orbit instead of being refused.
	Ask bool `json:"ask,omitempty"`
	// Office "local" allows a folder of office code. What the harness says and the lines it
	// changes then stay on this computer: Orbit is told states and file names only.
	Office string `json:"office,omitempty"`
	// Herdr tells Orbit about the Claude Code sessions the owner runs in this folder in
	// Herdr, and which files they changed. It starts and types nothing.
	Herdr bool `json:"herdr,omitempty"`
}

// refuses says whether this folder is never worked on, or pushed to, with the address in
// text. The office's own host is what "local" is for; vaults and the like stay refused with it.
func (w Workspace) refuses(text string) bool {
	if w.local() {
		text = officeHost.ReplaceAllString(text, "")
	}
	return forbidden.MatchString(text)
}

// local says whether the code of this folder must not leave the computer.
func (w Workspace) local() bool { return w.Office == "local" }

var (
	office     = regexp.MustCompile(`(?i)fast-?8|gadjian|hadirr|baktiku`)
	officeHost = regexp.MustCompile(`(?i)fast-8\.com`)
	uuidRe     = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	modelRe    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/\[\]-]{0,59}$`)
	runRe      = regexp.MustCompile(`^r_[A-Za-z0-9_-]{11}$`)
	harnesses  = []string{"claude", "agy", "cmd", "dsh"}
	sessionRe  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{7,79}$`)
	modes      = []string{"default", "accept-edits", "plan", "full"}
)

func (r *Runs) check() error {
	if r.Parallel == 0 {
		r.Parallel = 2
	}
	if r.Minutes == 0 {
		r.Minutes = 60
	}
	if r.Idle == 0 {
		r.Idle = 15
	}
	if r.Parallel < 1 || r.Parallel > 8 || r.Minutes < 1 || r.Minutes > 360 || r.Idle < 1 || r.Idle > 360 {
		return errors.New("parallel is 1 to 8, minutes and idle 1 to 360")
	}
	if len(r.Workspaces) == 0 || len(r.Workspaces) > 30 {
		return errors.New("list 1 to 30 workspaces")
	}
	seen := map[string]bool{}
	for i := range r.Workspaces {
		w := &r.Workspaces[i]
		if w.Permission == "" {
			w.Permission = "default"
		}
		if err := w.check(); err != nil {
			return fmt.Errorf("workspace %q: %w", w.ID, err)
		}
		if seen[w.ID] {
			return fmt.Errorf("workspace %q is listed twice", w.ID)
		}
		seen[w.ID] = true
	}
	return nil
}

func (w Workspace) check() error {
	if !nameRe.MatchString(w.ID) {
		return errors.New("id must be lower case letters, digits and dashes")
	}
	if !filepath.IsAbs(w.Path) {
		return errors.New("path must be a full path")
	}
	clean := filepath.Clean(w.Path)
	home, _ := os.UserHomeDir()
	if filepath.Dir(clean) == clean || (home != "" && clean == filepath.Clean(home)) {
		return errors.New("name one project folder, not the whole disk or home folder")
	}
	// A clone of office code is refused also under another name.
	remotes, _ := os.ReadFile(filepath.Join(clean, ".git", "config"))
	if w.Office != "" && !w.local() {
		return errors.New(`office is "local" or left out`)
	}
	if w.refuses(string(remotes)) {
		return errors.New("this folder is never worked on from Orbit")
	}
	if !w.local() && (office.MatchString(w.ID+" "+clean) || office.Match(remotes)) {
		return errors.New(`office code is only worked on with "office": "local", where code stays on this computer`)
	}
	if w.local() && w.Ask {
		return errors.New("ask sends commands to Orbit, which an office folder never does")
	}
	if w.local() && w.Herdr {
		return errors.New("herdr sends file names of what you do by hand, which an office folder never does")
	}
	if st, err := os.Stat(clean); err != nil || !st.IsDir() {
		return errors.New("there is no such folder")
	}
	if len(w.Harness) == 0 {
		return fmt.Errorf("list the harnesses, of %s", strings.Join(harnesses, ", "))
	}
	for _, h := range w.Harness {
		if !slices.Contains(harnesses, h) {
			return fmt.Errorf("unknown harness %q", h)
		}
	}
	if !slices.Contains(modes, w.Permission) {
		return fmt.Errorf("permission is one of %s", strings.Join(modes, ", "))
	}
	if len(w.Checks) > maxChecks || slices.ContainsFunc(w.Checks, func(c string) bool { return strings.TrimSpace(c) == "" || len(c) > 200 }) {
		return fmt.Errorf("checks are at most %d short commands", maxChecks)
	}
	if len(w.Setup) > maxChecks || slices.ContainsFunc(w.Setup, func(c string) bool { return strings.TrimSpace(c) == "" || len(c) > 200 }) {
		return fmt.Errorf("setup is at most %d short commands", maxChecks)
	}
	return nil
}

// Spec is what Orbit asks for.
type Spec struct {
	ID        string `json:"-"`
	Workspace string `json:"workspace,omitempty"`
	Harness   string `json:"harness,omitempty"`
	Prompt    string `json:"prompt,omitempty"`
	Session   string `json:"session,omitempty"`
	Resume    bool   `json:"resume,omitempty"`
	// Base is the branch the worktree of a new card starts from. The checkout's HEAD when empty.
	Base   string `json:"from,omitempty"`
	Model  string `json:"model,omitempty"`
	Effort string `json:"effort,omitempty"`
	// Limits the owner set in Orbit. They can only make a run shorter or cheaper.
	Minutes int          `json:"minutes,omitempty"`
	Turns   int          `json:"turns,omitempty"`
	Budget  float64      `json:"budget,omitempty"`
	Card    string       `json:"card,omitempty"`
	Files   []Attachment `json:"files,omitempty"`
	// Engine is "herdr" for a session in a terminal that the owner can watch and take over.
	Engine string `json:"engine,omitempty"`
	Title  string `json:"title,omitempty"`
	// Branch is the name the work gets when it is kept. Orbit's own when empty.
	Branch string `json:"branch,omitempty"`
	// Parent is the card whose worktree this one starts from, and is joined into.
	Parent string `json:"parent,omitempty"`
	// Update brings what the card starts from into its worktree first, conflicts included.
	Update bool `json:"update,omitempty"`
	// Settle is an update with the branch a merge refused: Into, or what the folder has checked out.
	Settle bool   `json:"settle,omitempty"`
	Into   string `json:"into,omitempty"`
	// Recheck starts no harness: it runs the checks and reads the changes again.
	Recheck bool `json:"recheck,omitempty"`
}

// Event is one thing that happened in a run. They are numbered, so that Orbit gets each once.
type Event struct {
	Seq  int    `json:"seq"`
	Kind string `json:"kind"` // queued, started, text, tool, plan, check, ask, answered, note, diff, done
	At   int64  `json:"at"`
	Text string `json:"text,omitempty"`
	Tool string `json:"tool,omitempty"`
	// For started: the commit the card's branches started from.
	Base string `json:"base,omitempty"`
	// For ask and answered.
	Ask string `json:"ask,omitempty"`
	// For plan: the steps the harness gave itself.
	Steps []Step `json:"steps,omitempty"`
	// For done.
	Usage   *Usage   `json:"usage,omitempty"`
	OK      bool     `json:"ok,omitempty"`
	Code    string   `json:"code,omitempty"`
	Session string   `json:"session,omitempty"`
	Denied  []string `json:"denied,omitempty"`
	// A decision the harness wants from the owner before it goes on.
	Question string   `json:"question,omitempty"`
	Options  []string `json:"options,omitempty"`
}

// Step is one line of a harness's own list of what it will do.
type Step struct {
	Text  string `json:"text"`
	State string `json:"state"` // pending, in_progress, completed
}

// Usage is what a run took, as far as the harness says.
type Usage struct {
	In    int     `json:"in,omitempty"`
	Out   int     `json:"out,omitempty"`
	Turns int     `json:"turns,omitempty"`
	Cost  float64 `json:"cost,omitempty"` // US dollars, as the harness estimates it
}

// Continue starts what an earlier start of this program left working in Herdr.
func (r *Runner) Continue() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.next()
}

const (
	maxPrompt = 64 * 1024
	maxOutput = 20 << 20
	chunk     = 16 * 1024
	batchMax  = 100
	batchSize = 256 * 1024
	maxKnown  = 100
	flushSlow = 2 * time.Second
	flushFast = 250 * time.Millisecond
	watchFor  = 45 * time.Second
)

type run struct {
	spec    Spec
	events  []Event // those Orbit has not confirmed
	seq     int
	done    bool
	text    strings.Builder
	output  int
	running bool
	stopped bool
	cancel  context.CancelFunc
}

// Runner owns the harnesses. It lives longer than any connection: what happens while Orbit is
// away is kept in a file per run and sent afterwards.
type Runner struct {
	// Origin is the address of Orbit: the only page that may read an office card here.
	Origin string
	desk   reviewDesk

	cfg   Runs
	dir   string
	strip []string // variables a harness must not see

	merging sync.Mutex // one merge or apply at a time
	mu      sync.Mutex
	runs    map[string]*run
	queue   []string
	busy    map[string]bool // cards and folders in use
	trees   trees
	active  int
	watched time.Time
	closed  bool
	news    chan struct{}
	wg      sync.WaitGroup
	gates   map[string]*gate // runs that may ask the owner
	asker   []string         // how this program is started as the tool that asks

	herdrMu    sync.Mutex
	herdrBases map[string]herdrBase // a session in Herdr and its checkout -> how it was first seen

	cat       sync.Mutex
	catalog   []Harness
	cataloged time.Time
}

// NewRunner reads what an earlier start left in dir. A run that did not end then was cut off.
func NewRunner(cfg Runs, dir string, strip []string) (*Runner, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	r := &Runner{cfg: cfg, dir: dir, strip: strip, runs: map[string]*run{}, busy: map[string]bool{}, gates: map[string]*gate{}, news: make(chan struct{}, 1)}
	if exe, err := os.Executable(); err == nil {
		r.asker = []string{exe, "approve-prompt"}
	}
	r.trees = trees{dir: filepath.Join(filepath.Dir(dir), "worktrees"), git: git{strip}}
	files, err := filepath.Glob(filepath.Join(dir, "r_*.jsonl"))
	if err != nil {
		return nil, err
	}
	for _, f := range files {
		id := strings.TrimSuffix(filepath.Base(f), ".jsonl")
		b, err := os.ReadFile(f)
		if err != nil || !runRe.MatchString(id) {
			continue
		}
		u := &run{spec: Spec{ID: id}}
		for _, line := range strings.Split(string(b), "\n") {
			var e Event
			if json.Unmarshal([]byte(line), &e) != nil || e.Seq <= u.seq {
				continue // the last line of a sudden end can be half written
			}
			u.events = append(u.events, e)
			u.seq, u.done = e.Seq, e.Kind == "done"
		}
		r.runs[id] = u
		if u.done {
			continue
		}
		// A terminal in Herdr does not end with this program, so its run goes on.
		if a, ok := r.recall(id); ok && r.refuse(a.Spec) == "" {
			u.spec = a.Spec
			u.spec.ID = id
			r.queue = append(r.queue, id)
			continue
		}
		r.add(u, Event{Kind: "done", Code: "interrupted"})
	}
	return r, nil
}

// Offer is what Orbit is told: names, never paths.
func (r *Runner) Offer() map[string]any {
	list := []map[string]any{}
	herdr := hcHere()
	for _, w := range r.cfg.Workspaces {
		list = append(list, map[string]any{"id": w.ID, "harness": w.Harness, "permission": w.Permission, "checks": len(w.Checks), "push": w.Push, "merge": w.Merge, "ask": w.Ask, "local": w.local(), "git": true, "settle": true, "herdr": herdr && !w.local(), "flow": true})
	}
	return map[string]any{"parallel": r.cfg.Parallel, "workspaces": list}
}

// Known lists the runs this computer still has something to say about.
func (r *Runner) Known() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []string{}
	for id := range r.runs {
		out = append(out, id)
	}
	slices.Sort(out)
	return out
}

func (r *Runner) workspace(id string) (Workspace, bool) {
	i := slices.IndexFunc(r.cfg.Workspaces, func(w Workspace) bool { return w.ID == id })
	if i < 0 {
		return Workspace{}, false
	}
	return r.cfg.Workspaces[i], true
}

// refuse says why a run can not be started here, or "".
func (r *Runner) refuse(s Spec) string {
	w, ok := r.workspace(s.Workspace)
	switch {
	case !ok || !slices.Contains(w.Harness, s.Harness) || (s.Engine == engineHerdr && w.local()):
		return "not_shared"
	// Claude Code takes the id of a new session, the others make their own.
	case (s.Harness == "claude" && !s.Recheck && !uuidRe.MatchString(s.Session)) || (s.Resume && !sessionRe.MatchString(s.Session)),
		s.Model != "" && !modelRe.MatchString(s.Model),
		s.Effort != "" && !slices.Contains(efforts[s.Harness], s.Effort),
		s.Card != "" && !cardRe.MatchString(s.Card),
		s.Base != "" && !goodBranch(s.Base),
		s.Branch != "" && !goodBranch(s.Branch),
		s.Into != "" && !goodBranch(s.Into),
		s.Parent != "" && (!cardRe.MatchString(s.Parent) || s.Parent == s.Card || s.Card == ""),
		s.Recheck && s.Card == "",
		s.Engine != "" && (s.Engine != engineHerdr || s.Harness != "claude" || s.Card == ""),
		(strings.TrimSpace(s.Prompt) == "" && !s.Recheck) || len(s.Prompt) > maxPrompt,
		s.Minutes < 0 || s.Turns < 0 || s.Turns > 500 || s.Budget < 0 || s.Budget > 1000,
		!goodFiles(s.Files):
		return "bad_request"
	case len(r.runs) >= maxKnown:
		return "too_busy"
	}
	return ""
}

// Start queues a run. The same run asked for twice is one run.
func (r *Runner) Start(s Spec) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed || !runRe.MatchString(s.ID) || r.runs[s.ID] != nil {
		return
	}
	code := r.refuse(s)
	u := &run{spec: s}
	r.runs[s.ID] = u
	if code != "" {
		r.add(u, Event{Kind: "done", Code: code})
		return
	}
	r.add(u, Event{Kind: "queued"})
	r.queue = append(r.queue, s.ID)
	r.next()
}

// key is what two runs must not share: the worktree of a card, or else the folder itself.
func (r *Runner) key(w Workspace, s Spec) string {
	if s.Card != "" {
		if _, err := os.Stat(filepath.Join(w.Path, ".git")); err == nil {
			return w.ID + "/" + s.Card
		}
	}
	return w.ID
}

// next starts queued runs while there is room.
func (r *Runner) next() {
	for i := 0; i < len(r.queue) && r.active < r.cfg.Parallel && !r.closed; {
		u := r.runs[r.queue[i]]
		if u == nil || u.done {
			r.queue = slices.Delete(r.queue, i, i+1)
			continue
		}
		w, _ := r.workspace(u.spec.Workspace)
		key := r.key(w, u.spec)
		if r.busy[key] {
			i++
			continue
		}
		r.queue = slices.Delete(r.queue, i, i+1)
		minutes := r.cfg.Minutes
		if u.spec.Minutes > 0 {
			minutes = min(minutes, u.spec.Minutes)
		}
		ctx, cancel := context.WithTimeout(context.Background(), time.Duration(minutes)*time.Minute)
		u.running, u.cancel = true, cancel
		r.busy[key] = true
		r.active++
		r.wg.Add(1)
		go r.work(ctx, u, w, key)
	}
}

func (r *Runner) work(ctx context.Context, u *run, w Workspace, key string) {
	defer r.wg.Done()
	defer u.cancel()
	say := func(e Event) {
		r.mu.Lock()
		defer r.mu.Unlock()
		r.emit(u, e)
	}
	var v *veil
	if w.local() {
		// Everything is kept here first. Only what the veil lets through goes to Orbit.
		v = newVeil(r.localLog(w.ID, u.spec))
		defer v.close()
		say = v.wrap(say)
	}
	idle := time.Duration(r.cfg.Idle) * time.Minute
	if u.spec.Harness == "cmd" {
		idle = 0 // Command Code says everything at its end.
	}
	ctx, stalled, beat, done := watch(ctx, idle, say)
	defer done()
	end := r.perform(ctx, u.spec, w, func(e Event) { beat(e); say(e) }, beat)
	if v != nil {
		v.keep(Event{Kind: "done", OK: end.OK, Code: end.Code, Text: end.Text, Question: end.Question, Options: end.Options, Denied: end.Denied})
		end = veiled(end)
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.recall(u.spec.ID); ok && r.closed && !u.stopped {
		// It works on in Herdr. The next start of this program finds it there.
		u.running = false
		r.active--
		return
	}
	switch {
	case r.closed:
		end.OK, end.Code = false, "interrupted"
	case u.stopped:
		end.OK, end.Code = false, "stopped"
	case stalled():
		end.OK, end.Code = false, "stalled"
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		end.OK, end.Code = false, "timeout"
	}
	end.Kind = "done"
	r.add(u, end)
	u.running = false
	r.busy[key] = false
	r.active--
	r.next()
}

// perform prepares the folder, runs the harness and reports what changed.
func (r *Runner) perform(ctx context.Context, s Spec, w Workspace, say, beat func(Event)) Event {
	dir, t, isRepo := w.Path, tree{}, false
	_, again := r.recall(s.ID)
	if s.Card != "" {
		if !again && hcHere() {
			if herdrBusy(ctx, s.Card) {
				return Event{Code: "herdr_working"}
			}
			if s.Engine != engineHerdr && !s.Recheck {
				herdrEnd(ctx, s.Card)
			}
		}
		base, target, err := s.Base, s.Branch, error(nil)
		if s.Branch != "" {
			// A branch that exists is gone on with.
			if _, err := r.trees.git.tip(ctx, w.Path, s.Branch); err == nil {
				base = s.Branch
			}
		}
		if s.Parent != "" {
			s.Base, target = base, "" // only the whole gets the name
			if base, err = r.parent(ctx, w, s); err != nil {
				return Event{Code: "worktree", Text: cut(err.Error(), 2000)}
			}
		}
		r.sweep(ctx)
		if t, isRepo, err = r.trees.open(ctx, w, s.Card, base, s.ID); err != nil {
			return Event{Code: "worktree", Text: cut(err.Error(), 2000)}
		}
		if isRepo && t.Target != target {
			t.Target = target
			if err := r.trees.save(w.ID, s.Card, t); err != nil {
				return Event{Code: "worktree", Text: cut(err.Error(), 2000)}
			}
		}
		if isRepo && s.Update && !again {
			from := base
			if s.Settle {
				from = s.Into
			}
			if err := r.trees.update(ctx, w, s.Card, from, &t); err != nil {
				return Event{Code: "worktree", Text: cut(err.Error(), 2000)}
			}
		}
		if isRepo {
			dir = t.work()
		}
	}
	if !again {
		say(Event{Kind: "started", Text: t.Branch, Base: t.Base})
	}
	if isRepo && t.Unready {
		if end, ok := r.setup(ctx, w, s.Card, t, say, beat); !ok {
			return end
		}
	}
	if s.Recheck {
		beat(Event{Kind: "hold"})
		return r.finish(ctx, s, w, dir, t, isRepo, Event{OK: true}, say)
	}
	if len(s.Files) > 0 {
		names, err := attach(dir, s.Files)
		if err != nil {
			return Event{Code: "attachment", Text: cut(err.Error(), 2000)}
		}
		s.Prompt += "\n\nFiles that belong to this task:\n" + strings.Join(names, "\n")
		// A session in Herdr that outlives this program still needs them.
		defer func() {
			if s.Engine != engineHerdr || !r.leaving() {
				_ = os.RemoveAll(filepath.Join(dir, attachDir))
			}
		}()
	}
	if s.Engine == engineHerdr && !hcReady(ctx, r.strip) {
		if again {
			return Event{Code: "herdr_closed"}
		}
		// The work is not held up by it, and the run says so.
		s.Engine = ""
		say(Event{Kind: "note", Code: "herdr_away"})
	}
	s.Prompt = withAgents(s.Prompt, s.Harness, w.Path, dir)
	var extra, env []string
	// Command Code takes no tool server for one run.
	if s.Harness != "cmd" && len(r.asker) > 0 {
		ask := w.Ask && s.Harness == "claude" && (w.Permission == "default" || w.Permission == "accept-edits")
		g, err := r.openGate(ctx, s.ID, ask, say)
		if err != nil {
			return Event{Code: "failed", Text: cut(err.Error(), 500)}
		}
		defer r.closeGate(s.ID, g)
		args, vars, cleanup, ok := attachTools(s, w, g, dir, r.asker)
		defer cleanup()
		switch {
		case ok:
			extra, env = args, vars
			s.Prompt += "\n\n" + tellProgress
		case ask:
			return Event{Code: "failed", Text: "the tool that asks you could not be set up"}
		default:
			say(Event{Kind: "note", Code: "no_progress_tool"})
		}
	}
	if s.Engine == engineHerdr {
		end := r.inHerdr(ctx, dir, w, s, say, beat, extra, env)
		beat(Event{Kind: "hold"})
		if r.leaving() {
			return end
		}
		return r.finish(ctx, s, w, dir, t, isRepo, end, say)
	}
	work := context.WithValue(context.WithValue(ctx, heardKey{}, func() { beat(Event{}) }), envKey{}, env)
	end := execute(work, dir, w, s, r.strip, say, extra...)
	// The checks are the owner's own commands and may be long and silent.
	beat(Event{Kind: "hold"})
	return r.finish(ctx, s, w, dir, t, isRepo, end, say)
}

// finish runs the checks and tells what changed, after whatever worked in the folder.
func (r *Runner) finish(ctx context.Context, s Spec, w Workspace, dir string, t tree, isRepo bool, end Event, say func(Event)) Event {
	// A harness that asks something is not done yet.
	if end.OK && end.Question == "" {
		for _, line := range w.Checks {
			if ctx.Err() != nil {
				break
			}
			say(check(ctx, dir, line, r.strip))
		}
	}
	if isRepo {
		// Also after a stop: what was changed until then can be looked at.
		diff, err := r.trees.diff(context.WithoutCancel(ctx), t)
		if err != nil {
			say(Event{Kind: "note", Code: "no_diff", Text: cut(err.Error(), 500)})
		}
		for _, piece := range linePieces(diff, chunk) {
			say(Event{Kind: "diff", Text: piece})
		}
		// What this run left stays, whatever the next one does.
		if _, err := r.trees.snapshot(context.WithoutCancel(ctx), t, "refs/orbit/run/"+s.Card+"/"+s.ID, "orbit: end of run"); err != nil {
			slog.Warn("could not keep the result of a run", "error", err)
		}
	}
	return end
}

// sweep takes away worktrees that were left alone for long. A card in use is left be.
func (r *Runner) sweep(ctx context.Context) {
	r.trees.sweep(ctx, time.Now(), func(key string) (func(), bool) {
		r.mu.Lock()
		defer r.mu.Unlock()
		if r.busy[key] {
			return nil, false
		}
		r.busy[key] = true
		return func() {
			r.mu.Lock()
			defer r.mu.Unlock()
			r.busy[key] = false
		}, true
	})
}

// Verdict is what the owner says about the work of a card.
type Verdict struct {
	Action  string // approve, approve-hunks, discard, push, open or peek
	Title   string
	Message string   // of the commit; Orbit's own when empty
	Paths   []string // files to keep; all when nil
	Hunks   []Pick   // files of which only some hunks are kept, with approve-hunks
	Push    bool     // after an approval
	Into    string   // the branch to merge into; the one that is checked out when empty
	Parent  string   // the card to join into
}

// Review keeps, drops or pushes the work of a card, when the owner has looked at it.
func (r *Runner) Review(ctx context.Context, workspace, card string, v Verdict) (map[string]any, error) {
	w, ok := r.workspace(workspace)
	if !ok || !cardRe.MatchString(card) || (v.Action != "approve" && v.Action != "approve-hunks" && v.Action != "discard" && v.Action != "push" && v.Action != "open" && v.Action != "peek" && v.Action != "merge" && v.Action != "apply" && v.Action != "pr" && v.Action != "join") {
		return nil, &Error{Code: "not_shared"}
	}
	r.mu.Lock()
	key := w.ID + "/" + card
	if r.busy[key] || r.busy[w.ID] {
		r.mu.Unlock()
		return nil, &Error{Code: "too_busy"}
	}
	r.busy[key] = true
	r.mu.Unlock()
	defer func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		r.busy[key] = false
		r.next()
	}()
	if v.Action == "approve" || v.Action == "approve-hunks" || v.Action == "join" {
		if err := r.moved(ctx, w, card); err != nil {
			return nil, err
		}
	}
	switch v.Action {
	case "join":
		return r.join(ctx, w, card, v)
	case "discard":
		herdrEnd(ctx, card)
		if t, ok := r.trees.load(w.ID, card); ok {
			// Thrown away, and still in the repository for whoever did it by mistake.
			if err := r.trees.leave(ctx, t, card); err != nil {
				slog.Warn("could not keep what was thrown away", "error", err)
			}
			if err := r.trees.remove(ctx, w.ID, card, t); err != nil {
				return nil, &Error{Code: "server_failed", Message: cut(err.Error(), 400)}
			}
			r.trees.drop(ctx, t.Repo, card)
		}
		return map[string]any{}, nil
	case "push":
		return r.push(ctx, w, card)
	case "pr":
		return r.pr(ctx, w, card, strings.TrimSpace(cut(strings.ReplaceAll(v.Title, "\n", " "), 200)))
	case "merge", "apply":
		// Two of them in one folder would write over each other.
		r.merging.Lock()
		defer r.merging.Unlock()
		if v.Action == "merge" {
			return r.merge(ctx, w, card, v.Into)
		}
		return r.apply(ctx, w, card)
	case "open":
		return r.open(ctx, w, card)
	case "peek":
		if !w.local() {
			return nil, &Error{Code: "not_shared"}
		}
		return r.peek(ctx, w, card)
	}
	message := strings.TrimSpace(cut(v.Message, 2000))
	if message == "" {
		message = "orbit: " + strings.TrimSpace(cut(strings.ReplaceAll(v.Title, "\n", " "), 200))
	}
	if (v.Action == "approve-hunks") != (len(v.Hunks) > 0) {
		return nil, &Error{Code: "not_shared"}
	}
	// The folder of the terminal goes away with the worktree.
	defer herdrEnd(context.WithoutCancel(ctx), card)
	branch, commit, err := r.trees.keep(ctx, w.ID, card, message, v.Paths, v.Hunks...)
	if errors.Is(err, errMarks) {
		return nil, &Error{Code: "conflict_marks"}
	}
	if errors.Is(err, errMoved) {
		return nil, &Error{Code: "changes_moved"}
	}
	if err != nil {
		if w.local() {
			return nil, &Error{Code: "server_failed"}
		}
		return nil, &Error{Code: "server_failed", Message: cut(err.Error(), 400)}
	}
	out := map[string]any{"branch": branch, "commit": commit}
	if v.Push && branch != "" {
		// The commit is made either way. A push that fails is said along with it.
		if pushed, err := r.push(ctx, w, card); err != nil {
			e := errFailed
			errors.As(err, &e)
			out["push_error"] = e.Code
		} else {
			out["pushed"], out["compare"] = true, pushed["compare"]
		}
	}
	return out, nil
}

// emit gathers text into pieces, so that a stream of words is not a stream of messages.
func (r *Runner) emit(u *run, e Event) {
	if u.done {
		return
	}
	// The diff comes last and has its own limit: it must not be cut away with the chatter.
	if e.Kind == "diff" || e.Kind == "check" || e.Kind == "ask" || e.Kind == "answered" || e.Kind == "started" || e.Kind == "note" {
		r.add(u, e)
		return
	}
	if u.output > maxOutput {
		return
	}
	u.output += len(e.Text) + len(e.Tool) + 32
	if u.output > maxOutput {
		r.add(u, Event{Kind: "note", Code: "output_cut"})
		return
	}
	if e.Kind != "text" {
		r.add(u, e)
		return
	}
	u.text.WriteString(e.Text)
	if u.text.Len() >= chunk {
		r.flush(u)
	}
}

func (r *Runner) flush(u *run) {
	if u.text.Len() == 0 {
		return
	}
	s := u.text.String()
	u.text.Reset()
	for _, p := range pieces(s, chunk) {
		r.append(u, Event{Kind: "text", Text: p})
	}
}

// pieces cuts s without cutting a letter in half.
func pieces(s string, size int) []string {
	var out []string
	for len(s) > 0 {
		n := len(s)
		if n > size {
			n = size
			for n > 0 && s[n]&0xC0 == 0x80 {
				n--
			}
		}
		out = append(out, s[:n])
		s = s[n:]
	}
	return out
}

// linePieces cuts after a line where it can, so that what reads a diff piece by piece sees whole lines.
func linePieces(s string, size int) []string {
	var out []string
	for len(s) > size {
		n := strings.LastIndexByte(s[:size], '\n') + 1
		if n == 0 {
			out = append(out, pieces(s[:size+1], size)[0])
			s = s[len(out[len(out)-1]):]
			continue
		}
		out, s = append(out, s[:n]), s[n:]
	}
	if s != "" {
		out = append(out, s)
	}
	return out
}

// add keeps the order: text that was gathered comes before whatever follows it.
func (r *Runner) add(u *run, e Event) {
	r.flush(u)
	r.append(u, e)
}

func (r *Runner) append(u *run, e Event) {
	u.seq++
	e.Seq, e.At = u.seq, time.Now().Unix()
	u.events = append(u.events, e)
	if e.Kind == "done" {
		u.done = true
	}
	if err := r.write(u.spec.ID, e); err != nil {
		slog.Warn("could not keep the output of a run", "error", err)
	}
	// Words and tool calls can wait to be sent together. A change of state can not.
	if e.Kind != "text" && e.Kind != "tool" {
		r.wake()
	}
}

// wake has deliver send what there is without waiting.
func (r *Runner) wake() {
	select {
	case r.news <- struct{}{}:
	default:
	}
}

func (r *Runner) file(id string) string { return filepath.Join(r.dir, id+".jsonl") }

func (r *Runner) write(id string, e Event) error {
	f, err := os.OpenFile(r.file(id), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	b, err := json.Marshal(e)
	if err != nil {
		return err
	}
	if _, err := f.Write(append(b, '\n')); err != nil {
		return err
	}
	if e.Kind == "done" {
		return f.Sync()
	}
	return nil
}

// Stop ends a run, whether it works or waits.
func (r *Runner) Stop(id string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	u := r.runs[id]
	switch {
	case u == nil:
		// Orbit believes in a run that is not here: say that it is over.
		if runRe.MatchString(id) {
			u = &run{spec: Spec{ID: id}}
			r.runs[id] = u
			r.add(u, Event{Kind: "done", Code: "stopped"})
		}
	case u.done:
	case u.running:
		u.stopped = true
		u.cancel()
	default:
		r.add(u, Event{Kind: "done", Code: "stopped"})
	}
}

// Ack drops what Orbit has stored. A run that is over and fully confirmed is forgotten.
func (r *Runner) Ack(id string, seq int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	u := r.runs[id]
	if u == nil {
		return
	}
	i := 0
	for i < len(u.events) && u.events[i].Seq <= seq {
		i++
	}
	u.events = u.events[i:]
	if u.done && len(u.events) == 0 {
		delete(r.runs, id)
		_ = os.Remove(r.file(id))
	}
}

// Watch is on while somebody has the output open, which makes it arrive sooner.
func (r *Runner) Watch(on bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.watched = time.Time{}
	if on {
		r.watched = time.Now().Add(watchFor)
		r.wake()
	}
}

type batch struct {
	Type   string  `json:"type"`
	ID     string  `json:"id"`
	Events []Event `json:"events"`
}

// pending returns what has not been sent on this connection yet.
func (r *Runner) pending(sent map[string]int) []batch {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []batch
	for id, u := range r.runs {
		r.flush(u)
		b, size := batch{Type: "events", ID: id}, 0
		for _, e := range u.events {
			if e.Seq <= sent[id] {
				continue
			}
			if n := len(e.Text); len(b.Events) >= batchMax || (size+n > batchSize && len(b.Events) > 0) {
				out, b.Events, size = append(out, b), nil, 0
			}
			b.Events = append(b.Events, e)
			size += len(e.Text)
			sent[id] = e.Seq
		}
		if len(b.Events) > 0 {
			out = append(out, b)
		}
	}
	return out
}

// deliver sends events over one connection until it ends. A new connection starts again from
// the first event that was not confirmed.
func (r *Runner) deliver(ctx context.Context, send func([]byte) error) {
	sent := map[string]int{}
	for {
		for _, b := range r.pending(sent) {
			if send(raw(b)) != nil {
				return
			}
		}
		r.mu.Lock()
		wait := flushSlow
		if time.Now().Before(r.watched) {
			wait = flushFast
		}
		r.mu.Unlock()
		// Gather for a while, unless something happens that can not wait.
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		case <-r.news:
		}
	}
}

func (r *Runner) idle() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.active == 0 && len(r.queue) == 0
}

// Close ends every harness. What was cut off is told to Orbit at the next start.
func (r *Runner) Close() {
	r.desk.close()
	r.mu.Lock()
	r.closed = true
	for _, u := range r.runs {
		if u.running {
			u.cancel()
		} else if _, ok := r.recall(u.spec.ID); !ok && !u.done {
			r.add(u, Event{Kind: "done", Code: "interrupted"})
		}
	}
	r.mu.Unlock()
	r.wg.Wait()
}
