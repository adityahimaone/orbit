package link

// Orbit Desktop asks here. It is a socket file that only the user of this computer can open,
// never a port. What is about this computer is answered here. What is about Orbit goes over
// the connection to Orbit, which decides by itself what this computer may see and do, so the
// app needs no sign-in and keeps no token.

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	deskMax = 64 * 1024
	// A request of an app carries the input of a tool, so it may be larger than the app's own.
	deskHubMax  = hubMax + 1024
	deskAtOnce  = 16
	deskTimeout = 25 * time.Second
	logTail     = 64 * 1024
	brokenWait  = time.Minute
	// careFresh is how long the app's last word counts. It speaks every minute.
	careFresh = 3 * time.Minute
)

var (
	errOffline  = &Error{Code: "offline", Message: "not connected to Orbit"}
	errDeskAsk  = &Error{Code: "bad_request"}
	errDeskOld  = &Error{Code: "config_changed", Message: "another change waits now"}
	errDeskNone = &Error{Code: "not_found"}
	errDeskBusy = &Error{Code: "too_busy", Message: "an agent works on this computer"}
)

// Desk answers the desktop app. All methods work on nil, for a computer without one.
type Desk struct {
	l    net.Listener
	file string

	mu      sync.Mutex
	client  *Client
	places  Places
	again   context.CancelFunc
	send    func([]byte) error // nil: not connected
	since   time.Time          // of the state it is in
	problem string
	broken  string // the code of what keeps it from starting
	paused  bool
	wake    chan struct{}
	waiting map[string]chan []byte
	last    int
	care    Care
	careAt  time.Time
}

type deskAsk struct {
	Op   string          `json:"op"`
	Args json.RawMessage `json:"args"`
}

// OpenDesk listens on a socket file of this user.
func OpenDesk(file string) (*Desk, error) {
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return nil, err
	}
	if c, err := net.DialTimeout("unix", file, time.Second); err == nil {
		c.Close()
		return nil, errors.New("another orbit-link already answers it")
	}
	// Left by a copy that ended suddenly.
	if err := os.Remove(file); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	l, err := net.Listen("unix", file)
	if err != nil {
		return nil, err
	}
	// Windows takes the rights of the folder, which only this user has.
	if runtime.GOOS != "windows" {
		if err := os.Chmod(file, 0o600); err != nil {
			l.Close()
			return nil, err
		}
	}
	d := &Desk{l: l, file: file, since: time.Now(), wake: make(chan struct{}), waiting: map[string]chan []byte{}}
	go d.accept()
	return d, nil
}

func (d *Desk) Close() error { return d.l.Close() }

func (d *Desk) accept() {
	room := make(chan struct{}, deskAtOnce)
	for {
		c, err := d.l.Accept()
		if errors.Is(err, net.ErrClosed) {
			return
		}
		if err != nil {
			time.Sleep(time.Second)
			continue
		}
		room <- struct{}{}
		go func() {
			defer func() { c.Close(); <-room }()
			_ = c.SetDeadline(time.Now().Add(deskTimeout + 5*time.Second))
			d.serve(c)
		}()
	}
}

// serve reads one request and writes one answer, each a line.
func (d *Desk) serve(c io.ReadWriter) {
	line, err := bufio.NewReader(io.LimitReader(c, deskHubMax)).ReadBytes('\n')
	var ask deskAsk
	if err != nil || json.Unmarshal(line, &ask) != nil || (ask.Op != "hub" && len(line) > deskMax) {
		return
	}
	if ask.Op == "hub" {
		// A tool can take longer than anything the app asks.
		if d, ok := c.(interface{ SetDeadline(time.Time) error }); ok {
			_ = d.SetDeadline(time.Now().Add(hubTimeout + 5*time.Second))
		}
	}
	res, err := d.do(ask)
	reply := map[string]any{"ok": true, "result": res}
	if err != nil {
		e := errFailed
		errors.As(err, &e)
		reply = map[string]any{"ok": false, "code": e.Code, "message": e.Message}
	}
	_, _ = c.Write(append(raw(reply), '\n'))
}

func (d *Desk) do(ask deskAsk) (any, error) {
	d.mu.Lock()
	c, p := d.client, d.places
	d.mu.Unlock()
	if ask.Op == "status" {
		return d.status(), nil
	}
	// Kept even while offline, so that the next report has it.
	if ask.Op == "care" {
		var said Care
		if json.Unmarshal(ask.Args, &said) != nil {
			return nil, errDeskAsk
		}
		d.mu.Lock()
		defer d.mu.Unlock()
		d.care, d.careAt = said, time.Now()
		return nil, nil
	}
	// The two that help when it can not start.
	if ask.Op == "log" {
		return map[string]any{"lines": lastLines(p.Log, 200)}, nil
	}
	if c == nil && ask.Op == "restart" {
		d.retry()
		return nil, nil
	}
	if c == nil {
		return nil, errOffline // it is just starting
	}
	if ask.Op == "hub" {
		var h struct {
			App     string          `json:"app"`
			Message json.RawMessage `json:"message"`
		}
		if json.Unmarshal(ask.Args, &h) != nil || !ValidApp(h.App) || len(h.Message) == 0 {
			return nil, errDeskAsk
		}
		ctx, cancel := context.WithTimeout(context.Background(), hubTimeout)
		defer cancel()
		status, body, err := c.hub().Post(ctx, h.App, h.Message, time.Now())
		if err != nil {
			return nil, errOffline
		}
		return map[string]any{"status": status, "body": string(body)}, nil
	}
	var a struct {
		Op   string          `json:"op"`
		Args json.RawMessage `json:"args"`
		Card string          `json:"card"`
		Hash string          `json:"hash"`
		Q    string          `json:"q"`
		// For a change of one clip.
		Do     string `json:"do"`
		Clip   string `json:"clip"`
		Pinned bool   `json:"pinned"`
	}
	if len(ask.Args) > 0 && json.Unmarshal(ask.Args, &a) != nil {
		return nil, errDeskAsk
	}
	switch ask.Op {
	case "orbit":
		return d.relay(a.Op, a.Args)
	case "clips":
		found, err := Clips(c.Clipboard, a.Q)
		if err != nil {
			return nil, err
		}
		return map[string]any{"clips": found}, nil
	case "clip":
		if err := ClipAct(c.Clipboard, a.Do, a.Clip, a.Pinned); err != nil {
			return nil, err
		}
		return map[string]any{}, nil
	case "trees":
		if c.Runs == nil {
			return map[string]any{"trees": []any{}}, nil
		}
		return map[string]any{"trees": c.Runs.trees.list()}, nil
	case "tree":
		if c.Runs == nil {
			return nil, errDeskNone
		}
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return c.Runs.trees.look(ctx, a.Card)
	case "changes":
		return waitingView(p.Config)
	case "apply", "discard":
		// What was on screen is what gets decided.
		if h, err := waitingHash(p.Config); err != nil || h != a.Hash {
			return nil, errDeskOld
		}
		if ask.Op == "discard" {
			return nil, Discard(p.Config)
		}
		_, apply, err := Waiting(p.Config)
		if err != nil {
			return nil, err
		}
		slog.Info("the change of link.json was applied in the desktop app")
		return nil, apply()
	case "restart", "pause":
		// Runs would be cut off.
		if !c.Idle() {
			return nil, errDeskBusy
		}
		d.mu.Lock()
		if ask.Op == "pause" {
			d.paused = true
		}
		again := d.again
		d.mu.Unlock()
		again()
		return nil, nil
	case "resume":
		d.mu.Lock()
		if d.paused {
			d.paused = false
			close(d.wake)
			d.wake = make(chan struct{})
		}
		d.mu.Unlock()
		return nil, nil
	}
	return nil, errDeskAsk
}

func (d *Desk) status() map[string]any {
	d.mu.Lock()
	defer d.mu.Unlock()
	host, _ := os.Hostname()
	out := map[string]any{
		"version": Version, "built": Built(), "host": strings.TrimSuffix(host, ".local"), "connected": d.send != nil, "paused": d.paused,
		"since": d.since.Unix(), "problem": d.problem, "broken": d.broken, "config": d.places.Config, "log": d.places.Log, "runs": []any{},
	}
	c := d.client
	if c == nil {
		return out
	}
	out["origin"], out["servers"] = strings.TrimSuffix(c.URL, "/"), len(c.Pool.servers)
	if c.Runs != nil {
		names := []string{}
		for _, w := range c.Runs.cfg.Workspaces {
			names = append(names, w.ID)
		}
		out["workspaces"], out["runs"] = names, c.Runs.working()
	}
	if c.Shells != nil {
		out["terminals"] = len(c.Shells.Offer())
	}
	if c.Edit != nil {
		out["manage"] = c.Edit.State()
	}
	_, err := os.Stat(waitingFile(d.places.Config))
	out["waiting"] = err == nil
	return out
}

// said is what the app last told about this computer, while that is fresh.
func (d *Desk) said() Care {
	if d == nil {
		return Care{}
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if time.Since(d.careAt) > careFresh {
		return Care{}
	}
	return d.care
}

// Use is called at each start with the files that are read now.
func (d *Desk) Use(c *Client, p Places, again context.CancelFunc) {
	if d == nil {
		return
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	c.Desk = d
	d.client, d.places, d.again, d.problem, d.broken = c, p, again, "", ""
}

// Broken keeps the app informed while the files here do not allow a connection. It returns when
// one of them changed, the owner asks, or after a while, or false when ctx ends.
func (d *Desk) Broken(ctx context.Context, p Places, err error) bool {
	code, text := "failed", err.Error()
	if e := (*Error)(nil); errors.As(err, &e) {
		code, text = e.Code, e.Message
	}
	d.mu.Lock()
	if d.broken == "" {
		d.since = time.Now()
	}
	d.client, d.places, d.problem, d.broken = nil, p, text, code
	wake := d.wake
	d.mu.Unlock()
	look := time.NewTicker(lookEvery)
	defer look.Stop()
	end := time.After(brokenWait)
	for was := Stamp(p); ; {
		select {
		case <-ctx.Done():
			return false
		case <-wake:
			return true
		case <-end:
			return true
		case <-look.C:
			if Stamp(p) != was {
				return true
			}
		}
	}
}

func (d *Desk) retry() {
	d.mu.Lock()
	defer d.mu.Unlock()
	close(d.wake)
	d.wake = make(chan struct{})
}

// Wait returns when the owner has not paused it, or false when ctx ends.
func (d *Desk) Wait(ctx context.Context) bool {
	if d == nil {
		return true
	}
	for {
		d.mu.Lock()
		paused, wake := d.paused, d.wake
		d.mu.Unlock()
		if !paused {
			return true
		}
		select {
		case <-ctx.Done():
			return false
		case <-wake:
		}
	}
}

func (d *Desk) connected(send func([]byte) error) (gone func()) {
	if d == nil {
		return func() {}
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	d.send, d.since, d.problem = send, time.Now(), ""
	return func() {
		d.mu.Lock()
		defer d.mu.Unlock()
		d.send, d.since = nil, time.Now()
		for id, w := range d.waiting {
			close(w)
			delete(d.waiting, id)
		}
	}
}

func (d *Desk) lost(err error) {
	if d == nil || err == nil {
		return
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	d.problem = err.Error()
}

// relay asks Orbit and waits for its answer.
func (d *Desk) relay(op string, args json.RawMessage) (any, error) {
	d.mu.Lock()
	send := d.send
	if send == nil {
		d.mu.Unlock()
		return nil, errOffline
	}
	d.last++
	id := strconv.Itoa(d.last)
	w := make(chan []byte, 1)
	d.waiting[id] = w
	d.mu.Unlock()
	defer func() {
		d.mu.Lock()
		delete(d.waiting, id)
		d.mu.Unlock()
	}()
	if len(args) == 0 {
		args = json.RawMessage("{}")
	}
	if send(raw(map[string]any{"type": "desk", "id": id, "op": op, "args": args})) != nil {
		return nil, errOffline
	}
	select {
	case b, ok := <-w:
		if !ok {
			// It was sent, so it may have happened.
			return nil, &Error{Code: "link_lost"}
		}
		var a struct {
			OK     bool            `json:"ok"`
			Code   string          `json:"code"`
			Result json.RawMessage `json:"result"`
		}
		if json.Unmarshal(b, &a) != nil {
			return nil, errFailed
		}
		if !a.OK {
			return nil, &Error{Code: a.Code}
		}
		return a.Result, nil
	case <-time.After(deskTimeout):
		// An Orbit from before this feature says nothing.
		return nil, &Error{Code: "no_answer"}
	}
}

func (d *Desk) answered(id string, b []byte) {
	if d == nil {
		return
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if w := d.waiting[id]; w != nil {
		w <- b
		delete(d.waiting, id)
	}
}

// lastLines gives the end of a log.
func lastLines(file string, n int) []string {
	f, err := os.Open(file)
	if err != nil {
		return []string{}
	}
	defer f.Close()
	cut := false
	if st, err := f.Stat(); err == nil && st.Size() > logTail {
		_, _ = f.Seek(-logTail, io.SeekEnd)
		cut = true
	}
	b, _ := io.ReadAll(io.LimitReader(f, logTail))
	lines := strings.Split(strings.TrimRight(strings.ToValidUTF8(string(b), ""), "\n"), "\n")
	if cut {
		lines = lines[1:]
	}
	return lines[max(0, len(lines)-n):]
}

func waitingHash(config string) (string, error) {
	b, err := os.ReadFile(waitingFile(config))
	return hashOf(b), err
}

// waitingView shows the change of link.json that waits for a yes, or nil.
func waitingView(config string) (any, error) {
	hash, err := waitingHash(config)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	w, err := readWaiting(config)
	if err != nil {
		return nil, err
	}
	before, err := os.ReadFile(config)
	if err != nil {
		return nil, err
	}
	changes, _, err := Waiting(config)
	out := map[string]any{"hash": hash, "at": w.At, "before": string(before), "after": w.Text, "changes": changes}
	if err != nil {
		// It no longer fits, so it can only be thrown away.
		out["problem"] = err.Error()
	}
	return out, nil
}

// Tree is the worktree of a card on this computer.
type Tree struct {
	Card      string `json:"card"`
	Workspace string `json:"workspace"`
	Branch    string `json:"branch"`
	Dir       string `json:"dir"`
	Changed   int    `json:"changed"`
}

func (s trees) list() []Tree {
	out := []Tree{}
	files, _ := filepath.Glob(filepath.Join(s.dir, "*", "c_*.json"))
	for _, f := range files {
		card, workspace := strings.TrimSuffix(filepath.Base(f), ".json"), filepath.Base(filepath.Dir(f))
		if t, ok := s.read(workspace, card); ok && t.Expired == "" && cardRe.MatchString(card) {
			out = append(out, Tree{Card: card, Workspace: workspace, Branch: t.Branch, Dir: t.work()})
		}
	}
	return out
}

// look also counts what changed since the card was started, committed or not. It writes nothing.
func (s trees) look(ctx context.Context, card string) (any, error) {
	list := s.list()
	i := slices.IndexFunc(list, func(t Tree) bool { return t.Card == card })
	if i < 0 {
		return nil, errDeskNone
	}
	v := list[i]
	t, _ := s.load(v.Workspace, card)
	names := map[string]bool{}
	for _, args := range [][]string{{"diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", "--ignore-submodules=all", t.Base}, {"ls-files", "--others", "--exclude-standard", "-z"}} {
		out, err := s.git.in(ctx, t, append([]string{"--no-optional-locks"}, args...)...)
		if err != nil {
			return nil, err
		}
		for _, n := range strings.Split(out, "\x00") {
			if n != "" && !strings.Contains("/"+n, "/"+attachDir+"/") {
				names[n] = true
			}
		}
	}
	v.Changed = len(names)
	return v, nil
}

// Working is a run that goes on or waits for its turn here.
type Working struct {
	Card    string `json:"card"`
	Harness string `json:"harness"`
	Running bool   `json:"running"`
}

func (r *Runner) working() []Working {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []Working{}
	for _, u := range r.runs {
		if !u.done {
			out = append(out, Working{u.spec.Card, u.spec.Harness, u.running})
		}
	}
	slices.SortFunc(out, func(a, b Working) int { return strings.Compare(a.Card, b.Card) })
	return out
}
