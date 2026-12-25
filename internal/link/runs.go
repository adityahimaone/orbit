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
	Minutes    int         `json:"minutes,omitempty"`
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
}

var (
	office    = regexp.MustCompile(`(?i)fast-?8|gadjian|hadirr|baktiku`)
	uuidRe    = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	modelRe   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/\[\]-]{0,59}$`)
	runRe     = regexp.MustCompile(`^r_[A-Za-z0-9_-]{11}$`)
	harnesses = []string{"claude"}
	modes     = []string{"default", "accept-edits", "plan", "full"}
)

func (r *Runs) check() error {
	if r.Parallel == 0 {
		r.Parallel = 2
	}
	if r.Minutes == 0 {
		r.Minutes = 60
	}
	if r.Parallel < 1 || r.Parallel > 8 || r.Minutes < 1 || r.Minutes > 360 {
		return errors.New("parallel is 1 to 8 and minutes 1 to 360")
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
	if office.MatchString(w.ID+" "+clean) || office.Match(remotes) || forbidden.Match(remotes) {
		return errors.New("office code is never worked on from Orbit")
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
	Model     string `json:"model,omitempty"`
}

// Event is one thing that happened in a run. They are numbered, so that Orbit gets each once.
type Event struct {
	Seq  int    `json:"seq"`
	Kind string `json:"kind"` // queued, started, text, tool, note, done
	At   int64  `json:"at"`
	Text string `json:"text,omitempty"`
	Tool string `json:"tool,omitempty"`
	// For done.
	OK      bool     `json:"ok,omitempty"`
	Code    string   `json:"code,omitempty"`
	Session string   `json:"session,omitempty"`
	Denied  []string `json:"denied,omitempty"`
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
	cfg   Runs
	dir   string
	strip []string // variables a harness must not see

	mu      sync.Mutex
	runs    map[string]*run
	queue   []string
	busy    map[string]bool // workspaces in use
	active  int
	watched time.Time
	closed  bool
	news    chan struct{}
	wg      sync.WaitGroup
}

// NewRunner reads what an earlier start left in dir. A run that did not end then was cut off.
func NewRunner(cfg Runs, dir string, strip []string) (*Runner, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	r := &Runner{cfg: cfg, dir: dir, strip: strip, runs: map[string]*run{}, busy: map[string]bool{}, news: make(chan struct{}, 1)}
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
		if !u.done {
			r.add(u, Event{Kind: "done", Code: "interrupted"})
		}
	}
	return r, nil
}

// Offer is what Orbit is told: names, never paths.
func (r *Runner) Offer() map[string]any {
	list := []map[string]any{}
	for _, w := range r.cfg.Workspaces {
		list = append(list, map[string]any{"id": w.ID, "harness": w.Harness, "permission": w.Permission})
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
	case !ok || !slices.Contains(w.Harness, s.Harness):
		return "not_shared"
	case !uuidRe.MatchString(s.Session) || (s.Model != "" && !modelRe.MatchString(s.Model)) || strings.TrimSpace(s.Prompt) == "" || len(s.Prompt) > maxPrompt:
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

// next starts queued runs while there is room. Two runs never share a folder.
func (r *Runner) next() {
	for i := 0; i < len(r.queue) && r.active < r.cfg.Parallel && !r.closed; {
		u := r.runs[r.queue[i]]
		if u == nil || u.done {
			r.queue = slices.Delete(r.queue, i, i+1)
			continue
		}
		if r.busy[u.spec.Workspace] {
			i++
			continue
		}
		r.queue = slices.Delete(r.queue, i, i+1)
		w, _ := r.workspace(u.spec.Workspace)
		ctx, cancel := context.WithTimeout(context.Background(), time.Duration(r.cfg.Minutes)*time.Minute)
		u.running, u.cancel = true, cancel
		r.busy[w.ID] = true
		r.active++
		r.wg.Add(1)
		go r.work(ctx, u, w)
	}
}

func (r *Runner) work(ctx context.Context, u *run, w Workspace) {
	defer r.wg.Done()
	defer u.cancel()
	r.mu.Lock()
	r.add(u, Event{Kind: "started"})
	r.mu.Unlock()
	end := execute(ctx, w, u.spec, r.strip, func(e Event) {
		r.mu.Lock()
		defer r.mu.Unlock()
		r.emit(u, e)
	})

	r.mu.Lock()
	defer r.mu.Unlock()
	switch {
	case r.closed:
		end.OK, end.Code = false, "interrupted"
	case u.stopped:
		end.OK, end.Code = false, "stopped"
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		end.OK, end.Code = false, "timeout"
	}
	end.Kind = "done"
	r.add(u, end)
	u.running = false
	r.busy[w.ID] = false
	r.active--
	r.next()
}

// emit gathers text into pieces, so that a stream of words is not a stream of messages.
func (r *Runner) emit(u *run, e Event) {
	if u.done {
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
	for len(s) > 0 {
		n := len(s)
		if n > chunk {
			n = chunk
			for n > 0 && s[n]&0xC0 == 0x80 { // not in the middle of a letter
				n--
			}
		}
		r.append(u, Event{Kind: "text", Text: s[:n]})
		s = s[n:]
	}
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
		select {
		case r.news <- struct{}{}:
		default:
		}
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
		// Gather for a while, and sleep longer when nothing happens at all.
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		if wait == flushSlow {
			select {
			case <-ctx.Done():
				return
			case <-r.news:
			default:
			}
		}
	}
}

// Close ends every harness. What was cut off is told to Orbit at the next start.
func (r *Runner) Close() {
	r.mu.Lock()
	r.closed = true
	for _, u := range r.runs {
		if u.running {
			u.cancel()
		} else if !u.done {
			r.add(u, Event{Kind: "done", Code: "interrupted"})
		}
	}
	r.mu.Unlock()
	r.wg.Wait()
}
