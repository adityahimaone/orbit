package link

// Herdr (herdr.dev) keeps terminals in a program of its own, herdr-core ("hc"). For a folder
// marked "herdr" in link.json, orbit-link tells Orbit which Claude Code sessions its owner
// runs there and which files they changed. It only listens: it sends hc nothing but the
// request to be told about changes, starts no terminal, types nothing and reads no screen.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	herdrSettle = 2 * time.Second // a change is told once it has stood this long
	herdrRetry  = 30 * time.Second
	herdrLine   = 4 << 20
	herdrFiles  = 100
	herdrMany   = 30
)

// HerdrFile is one file that differs from where its session was first seen.
type HerdrFile struct {
	Path string `json:"path"`
	Add  int    `json:"add"`
	Del  int    `json:"del"`
	New  bool   `json:"new,omitempty"` // not known to git yet, so without line counts
}

// HerdrSession is one Claude Code terminal in a folder that is shared. It carries no title,
// no command and nothing that was on the screen.
type HerdrSession struct {
	ID     string      `json:"id"` // the address in hc, such as "t7"
	Folder string      `json:"folder"`
	Branch string      `json:"branch,omitempty"`
	State  string      `json:"state"`
	Kind   string      `json:"kind,omitempty"` // of blocked: permission, question or auth
	Turn   int         `json:"turn"`
	Since  int64       `json:"since,omitempty"` // seconds
	Files  []HerdrFile `json:"files"`
	More   int         `json:"more,omitempty"` // files left out
	NoDiff bool        `json:"no_diff,omitempty"`
}

// HerdrReport is all that is known now. Herdr is "ok", "absent" (hc does not answer) or "off"
// (no folder is shared).
type HerdrReport struct {
	Type     string         `json:"type"`
	Herdr    string         `json:"herdr"`
	Sessions []HerdrSession `json:"sessions"`
}

type hcStatus struct {
	App   string `json:"app"`
	State string `json:"state"`
	Kind  string `json:"kind"`
}

type hcTerminal struct {
	Address    string    `json:"address"`
	Cwd        string    `json:"cwd"`
	State      string    `json:"state"`
	Turn       int       `json:"turn"`
	Status     *hcStatus `json:"status"`
	StatusMS   int64     `json:"status_ms"`
	Foreground *struct {
		Cwd string `json:"cwd"`
	} `json:"foreground"`
	Labels   map[string]string `json:"labels"`
	ExitCode *int              `json:"exit_code"`
}

// hcSockets lists where hc may listen, in the order it chooses itself. A socket path set in
// hc's own config file is not read; HC_SOCKET names it then.
func hcSockets() []string {
	if s := os.Getenv("HC_SOCKET"); s != "" {
		return []string{s}
	}
	var out []string
	if d := os.Getenv("XDG_RUNTIME_DIR"); d != "" {
		out = append(out, filepath.Join(d, "herdr-core", "default.sock"))
	}
	if uid := os.Getuid(); uid >= 0 {
		out = append(out, filepath.Join("/run/user", strconv.Itoa(uid), "herdr-core", "default.sock"))
	}
	state := os.Getenv("XDG_STATE_HOME")
	if state == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return out
		}
		state = filepath.Join(home, ".local", "state")
	}
	return append(out, filepath.Join(state, "herdr-core", "default", "default.sock"))
}

// dialHC connects to a running core. It never starts one.
func dialHC(ctx context.Context) (net.Conn, error) {
	err := errors.New("hc is not running")
	for _, path := range hcSockets() {
		c, e := (&net.Dialer{Timeout: 3 * time.Second}).DialContext(ctx, "unix", path)
		if e == nil {
			return c, nil
		}
	}
	return nil, err
}

func (r *Runner) herdrFolders() (out []Workspace) {
	for _, w := range r.cfg.Workspaces {
		// An office folder can not be marked (see check). This is the second lock.
		if w.Herdr && !w.local() {
			out = append(out, w)
		}
	}
	return out
}

// herdrWatch is what one subscription knows.
type herdrWatch struct{ terms map[string]hcTerminal }

// herdrBase is a checkout as it was when a session was first seen in it.
type herdrBase struct {
	commit string
	before map[string]string // what already differed then -> how the file looked
}

// sinceSeen lists what changed in a checkout since the session was first seen there. Work that
// was already uncommitted is left out until its file changes again. What was seen outlives a
// connection to Orbit, so that a reconnect does not hide what was committed.
func (r *Runner) sinceSeen(ctx context.Context, key, top string) ([]HerdrFile, error) {
	r.herdrMu.Lock()
	defer r.herdrMu.Unlock()
	base, seen := r.herdrBases[key]
	if !seen {
		head, err := r.trees.git.run(ctx, top, "rev-parse", "--verify", "HEAD")
		if err != nil {
			return nil, err
		}
		base = herdrBase{commit: strings.TrimSpace(head), before: map[string]string{}}
	}
	files, err := r.changedSince(ctx, top, base.commit)
	if err != nil {
		return nil, err
	}
	if !seen {
		for _, f := range files {
			base.before[f.Path] = looks(top, f.Path)
		}
		if r.herdrBases == nil {
			r.herdrBases = map[string]herdrBase{}
		}
		r.herdrBases[key] = base
	}
	return slices.DeleteFunc(files, func(f HerdrFile) bool {
		was, ok := base.before[f.Path]
		return ok && was == looks(top, f.Path)
	}), nil
}

// looks says enough about a file to notice that it was written again, without reading it.
func looks(top, path string) string {
	info, err := os.Lstat(filepath.Join(top, path))
	if err != nil {
		return "gone"
	}
	return fmt.Sprint(info.Size(), info.ModTime().UnixNano(), info.Mode())
}

// Herdr tells Orbit about the sessions of the shared folders until ctx is done.
func (r *Runner) Herdr(ctx context.Context, send func([]byte) error) {
	if len(r.herdrFolders()) == 0 {
		_ = send(raw(HerdrReport{Type: "herdr", Herdr: "off", Sessions: []HerdrSession{}}))
		return
	}
	var last []byte
	say := func(rep HerdrReport) bool {
		b := raw(rep)
		if bytes.Equal(b, last) {
			return true
		}
		last = b
		return send(b) == nil
	}
	for ctx.Err() == nil {
		if conn, err := dialHC(ctx); err == nil {
			r.follow(ctx, conn, &herdrWatch{terms: map[string]hcTerminal{}}, say)
			conn.Close()
		}
		if ctx.Err() != nil || !say(HerdrReport{Type: "herdr", Herdr: "absent", Sessions: []HerdrSession{}}) {
			return
		}
		select {
		case <-ctx.Done():
		case <-time.After(herdrRetry):
		}
	}
}

// follow reads one subscription until it ends.
func (r *Runner) follow(ctx context.Context, conn net.Conn, w *herdrWatch, say func(HerdrReport) bool) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	if _, err := conn.Write([]byte(`{"jsonrpc":"2.0","id":1,"method":"events.subscribe","params":{}}` + "\n")); err != nil {
		return
	}
	lines := make(chan []byte, 64)
	go func() {
		defer close(lines)
		in := bufio.NewScanner(conn)
		in.Buffer(make([]byte, 64*1024), herdrLine)
		for in.Scan() {
			select {
			case lines <- slices.Clone(in.Bytes()):
			case <-ctx.Done():
				return
			}
		}
	}()
	var due <-chan time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case line, ok := <-lines:
			if !ok {
				return
			}
			if w.apply(line) && due == nil {
				due = time.After(herdrSettle)
			}
		case <-due:
			due = nil
			if !say(r.herdrReport(ctx, w)) {
				return
			}
		}
	}
}

// apply takes in one line of hc and says whether something that is shown may have changed.
func (w *herdrWatch) apply(line []byte) bool {
	var m struct {
		Method string `json:"method"`
		Result *struct {
			Terminals []hcTerminal `json:"terminals"`
		} `json:"result"`
		Params struct {
			Type      string          `json:"type"`
			Terminal  string          `json:"terminal"`
			Data      json.RawMessage `json:"data"`
			Terminals []hcTerminal    `json:"terminals"`
		} `json:"params"`
	}
	if json.Unmarshal(line, &m) != nil {
		return false
	}
	replace := func(list []hcTerminal) bool {
		clear(w.terms)
		for _, t := range list {
			w.terms[t.Address] = t
		}
		return true
	}
	switch {
	case m.Result != nil: // the first answer
		return replace(m.Result.Terminals)
	case m.Method == "missed": // too much at once: this is how things are now
		return replace(m.Params.Terminals)
	case m.Method != "event":
		return false
	}
	p := m.Params
	t, known := w.terms[p.Terminal]
	switch p.Type {
	case "created", "restarted":
		var n hcTerminal
		if json.Unmarshal(p.Data, &n) != nil {
			return false
		}
		w.terms[n.Address] = n
	case "finished", "removed", "lost":
		delete(w.terms, p.Terminal)
		return known
	case "status":
		var d struct {
			Status   *hcStatus `json:"status"`
			StatusMS int64     `json:"status_ms"`
		}
		if !known || json.Unmarshal(p.Data, &d) != nil {
			return false
		}
		same := t.Status == d.Status || (t.Status != nil && d.Status != nil && *t.Status == *d.Status)
		t.Status, t.StatusMS = d.Status, d.StatusMS
		w.terms[p.Terminal] = t
		// Progress alone is not told: it comes many times a second.
		return !same
	case "turn":
		var d struct {
			Turn int `json:"turn"`
		}
		if !known || json.Unmarshal(p.Data, &d) != nil {
			return false
		}
		t.Turn = d.Turn
		w.terms[p.Terminal] = t
	case "foreground":
		if !known || json.Unmarshal(p.Data, &t.Foreground) != nil {
			return false
		}
		w.terms[p.Terminal] = t
	default:
		return false
	}
	return true
}

// place says which shared folder a session works in: the folder itself or any worktree of its
// repository. Office code is left out wherever it is found.
func (r *Runner) place(ctx context.Context, dir string, folders []Workspace) (id, top string, ok bool) {
	repo := func(dir string) (top, common string) {
		out, err := r.trees.git.run(ctx, dir, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir")
		lines := strings.Split(strings.TrimSpace(out), "\n")
		if err != nil || len(lines) != 2 {
			return "", ""
		}
		return lines[0], lines[1]
	}
	top, common := repo(dir)
	if top == "" {
		return "", "", false
	}
	remotes, _ := os.ReadFile(filepath.Join(common, "config"))
	if office.MatchString(top) || office.Match(remotes) {
		return "", "", false
	}
	for _, f := range folders {
		if f.refuses(string(remotes)) {
			continue
		}
		if _, c := repo(f.Path); c == common {
			return f.ID, top, true
		}
	}
	return "", "", false
}

func (r *Runner) herdrReport(ctx context.Context, w *herdrWatch) HerdrReport {
	rep := HerdrReport{Type: "herdr", Herdr: "ok", Sessions: []HerdrSession{}}
	folders := r.herdrFolders()
	ids := make([]string, 0, len(w.terms))
	for id := range w.terms {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	for _, id := range ids {
		t := w.terms[id]
		// The run of a card is shown on its card.
		if t.Labels[labelCard] != "" {
			continue
		}
		// "vps/t7" runs on another computer, so its folder is not one of this computer.
		if t.Status == nil || t.Status.App != "claude-code" || strings.Contains(id, "/") || len(rep.Sessions) == herdrMany {
			continue
		}
		dir := t.Cwd
		if t.Foreground != nil && t.Foreground.Cwd != "" {
			dir = t.Foreground.Cwd
		}
		folder, top, ok := r.place(ctx, dir, folders)
		if !ok {
			continue
		}
		s := HerdrSession{ID: id, Folder: folder, State: t.Status.State, Kind: t.Status.Kind, Turn: t.Turn, Since: t.StatusMS / 1000, Files: []HerdrFile{}}
		if branch, err := r.trees.git.run(ctx, top, "rev-parse", "--abbrev-ref", "HEAD"); err == nil {
			s.Branch = cut(strings.TrimSpace(branch), 200)
		}
		files, err := r.sinceSeen(ctx, id+"\x00"+top, top)
		if err != nil {
			s.NoDiff = true
		} else if len(files) > herdrFiles {
			s.Files, s.More = files[:herdrFiles], len(files)-herdrFiles
		} else {
			s.Files = files
		}
		rep.Sessions = append(rep.Sessions, s)
	}
	return rep
}

// changedSince lists what differs from base, without staging or writing anything: the owner
// is working in this folder.
func (r *Runner) changedSince(ctx context.Context, top, base string) ([]HerdrFile, error) {
	numstat, err := r.trees.git.run(ctx, top, "--no-optional-locks", "diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", base, "--")
	if err != nil {
		return nil, err
	}
	untracked, err := r.trees.git.run(ctx, top, "--no-optional-locks", "ls-files", "--others", "--exclude-standard", "-z")
	if err != nil {
		return nil, err
	}
	files := []HerdrFile{}
	for _, entry := range strings.Split(numstat, "\x00") {
		part := strings.SplitN(entry, "\t", 3)
		if len(part) != 3 {
			continue
		}
		add, _ := strconv.Atoi(part[0]) // "-" for a binary file
		del, _ := strconv.Atoi(part[1])
		files = append(files, HerdrFile{Path: cut(part[2], 500), Add: add, Del: del})
	}
	for _, p := range strings.Split(untracked, "\x00") {
		if p != "" {
			files = append(files, HerdrFile{Path: cut(p, 500), New: true})
		}
	}
	return files, nil
}
