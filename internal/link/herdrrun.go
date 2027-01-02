package link

// A run in Herdr: Claude Code works in a terminal of its own that the owner can watch, type in
// and take over, in the space of its folder. orbit-link starts it, reads what it says from the
// session file that Claude Code keeps, and learns from hc when it works, waits or is done. The
// terminal stays open after the run, until the card is kept or thrown away.

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

const (
	engineHerdr = "herdr"
	labelCard   = "orbit.card"
	labelRun    = "orbit.run"
	labelSess   = "orbit.session"
	herdrSaid   = "Herdr" // the "tool" of a question that is answered in the terminal
)

var (
	herdrPoll  = 700 * time.Millisecond
	herdrBoot  = 90 * time.Second // to the first sign of life
	herdrQuiet = 2                // looks that must agree that it is done
	trustAsk   = regexp.MustCompile(`(?i)^trust this folder$`)
	notSlug    = regexp.MustCompile(`[^a-z0-9]+`)
)

// attached is what is kept beside a run in Herdr, so that orbit-link can go on with it after
// it was started again: the terminal does not end with orbit-link.
type attached struct {
	Spec     Spec   `json:"spec"`
	ID       string `json:"id"`
	Terminal string `json:"terminal,omitempty"`
	Turn     int    `json:"turn"`
	File     string `json:"file,omitempty"`
	// Where this run begins in the session file, and how far it was told.
	Start  int64 `json:"start"`
	Offset int64 `json:"offset"`
	// Where the session asks the owner and shows its plan. The terminal keeps these for as
	// long as it lives, so a new orbit-link answers at the same place.
	Gate  string `json:"gate,omitempty"`
	Token string `json:"token,omitempty"`
}

func (r *Runner) herdrFile(run string) string { return filepath.Join(r.dir, run+".herdr.json") }

func (r *Runner) remember(a *attached) {
	r.mu.Lock()
	if g := r.gates[a.ID]; g != nil {
		a.Gate, a.Token = strings.TrimPrefix(g.url, "http://"), g.token
	}
	r.mu.Unlock()
	tmp := r.herdrFile(a.ID) + ".new"
	if err := os.WriteFile(tmp, raw(a), 0o600); err == nil {
		err = os.Rename(tmp, r.herdrFile(a.ID))
		if err != nil {
			slog.Warn("could not keep a run in Herdr", "error", err)
		}
	}
}

func (r *Runner) recall(run string) (a attached, ok bool) {
	b, err := os.ReadFile(r.herdrFile(run))
	return a, err == nil && json.Unmarshal(b, &a) == nil && a.ID == run
}

// hcTerm is one terminal, with what it says about itself.
type hcTerm struct {
	Address  string            `json:"address"`
	State    string            `json:"state"`
	Turn     int               `json:"turn"`
	ExitCode *int              `json:"exit_code"`
	Labels   map[string]string `json:"labels"`
	Status   *struct {
		App   string `json:"app"`
		State string `json:"state"`
		Kind  string `json:"kind"`
		Msg   string `json:"msg"`
	} `json:"status"`
}

func (t hcTerm) is(states ...string) bool {
	return t.Status != nil && slices.Contains(states, t.Status.State)
}

// herdrTerms are the live terminals that Orbit made for a card.
func herdrTerms(ctx context.Context, card string) (out []hcTerm) {
	var list struct {
		Terminals []hcTerm `json:"terminals"`
	}
	if card == "" || hc(ctx, "terminal.list", struct{}{}, &list) != nil {
		return nil
	}
	for _, t := range list.Terminals {
		if t.State == "live" && t.Labels[labelCard] == card && !strings.Contains(t.Address, "/") {
			out = append(out, t)
		}
	}
	return out
}

// herdrBusy says whether somebody has an agent of this card at work outside of a run.
func herdrBusy(ctx context.Context, card string) bool {
	return slices.ContainsFunc(herdrTerms(ctx, card), func(t hcTerm) bool { return t.is("working") })
}

// herdrEnd closes the terminals of a card: two agents never work in one worktree.
func herdrEnd(ctx context.Context, card string) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	for _, t := range herdrTerms(ctx, card) {
		_ = hc(ctx, "terminal.kill", map[string]any{"terminal": t.Address}, nil)
		_ = hc(ctx, "terminal.rm", map[string]any{"terminal": t.Address}, nil)
	}
}

// herdrArgs are the options of an interactive session. The task follows after "--", so that it
// is never read as an option.
func herdrArgs(w Workspace, s Spec, extra []string) []string {
	args := []string{"--permission-mode", claudeModes[w.Permission]}
	if s.Resume {
		args = append(args, "--resume", s.Session)
	} else {
		args = append(args, "--session-id", s.Session)
	}
	// Its own dialog would wait in the terminal. The task asks for a question block instead,
	// which reaches the owner in Orbit.
	args = append(args, "--disallowedTools", "AskUserQuestion")
	return append(append(args, choice(s)...), extra...)
}

// herdrAsks adds the hook that brings a permission dialog to Orbit. Whoever answers first
// counts: Orbit, or the owner in the terminal.
func herdrAsks(file string, command []string) ([]string, error) {
	hook := map[string]any{"type": "command", "command": quoted(command[0]) + " permission-hook", "timeout": int((askWait + time.Minute).Seconds())}
	settings := map[string]any{"hooks": map[string]any{"PermissionRequest": []any{map[string]any{"matcher": "*", "hooks": []any{hook}}}}}
	return []string{"--settings", file}, os.WriteFile(file, raw(settings), 0o600)
}

func quoted(s string) string { return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'" }

// PermissionHook is what Claude Code starts when it needs a yes in Herdr. It says nothing when
// Orbit can not be asked, and the dialog in the terminal decides.
func PermissionHook(ctx context.Context, in io.Reader, out io.Writer) error {
	url, token := os.Getenv(askEnv), os.Getenv(tokenEnv)
	var q struct {
		Tool  string         `json:"tool_name"`
		Input map[string]any `json:"tool_input"`
	}
	if url == "" || json.NewDecoder(io.LimitReader(in, 1<<20)).Decode(&q) != nil || q.Tool == "" {
		return nil
	}
	v := verdict(ctx, url, token, raw(map[string]any{"tool_name": q.Tool, "input": q.Input}))
	d := map[string]any{"behavior": "allow"}
	if v["behavior"] != "allow" {
		if v["message"] == noAnswer {
			return nil
		}
		d = map[string]any{"behavior": "deny", "message": v["message"]}
	}
	_, err := out.Write(append(raw(map[string]any{"hookSpecificOutput": map[string]any{"hookEventName": "PermissionRequest", "decision": d}}), '\n'))
	return err
}

func slug(s string, max int) string {
	s = strings.Trim(notSlug.ReplaceAllString(strings.ToLower(s), "-"), "-")
	return strings.Trim(s[:min(len(s), max)], "-")
}

// inHerdr runs a card in Herdr and says how it went. leave is true when orbit-link ends and the
// run goes on without it.
func (r *Runner) inHerdr(ctx context.Context, dir string, w Workspace, s Spec, say, beat func(Event), extra, env []string) Event {
	a, again := r.recall(s.ID)
	if again && a.Terminal != "" {
		if t, err := herdrGet(ctx, a.Terminal); err != nil || t.State != "live" || t.Labels[labelRun] != s.ID || t.Status == nil {
			// The computer was started again: the session goes on in a new terminal.
			if _, ok := sessionFile(s.Session); ok {
				s.Resume, s.Prompt = true, "Go on with the task. It was interrupted."
			}
			again = false
		}
	}
	if !again {
		var end Event
		if a, end = r.launch(ctx, dir, w, s, say, extra, env); end.Kind == "done" {
			return end
		}
		r.remember(&a)
	}
	end := r.attend(ctx, &a, say, beat)
	if !r.leaving() {
		_ = os.Remove(r.herdrFile(s.ID))
	}
	return end
}

// leaving says whether orbit-link is ending.
func (r *Runner) leaving() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.closed
}

func herdrGet(ctx context.Context, address string) (t hcTerm, err error) {
	err = hc(ctx, "terminal.get", map[string]any{"terminal": address}, &t)
	return t, err
}

// launch gives the task to the session that is still open, or opens one.
func (r *Runner) launch(ctx context.Context, dir string, w Workspace, s Spec, say func(Event), extra, env []string) (attached, Event) {
	a := attached{Spec: s, ID: s.ID}
	failed := func(code string, err error) (attached, Event) {
		e := Event{Kind: "done", Code: code}
		if err != nil {
			e.Text = cut(err.Error(), 500)
		}
		return a, e
	}
	if f, ok := sessionFile(s.Session); ok {
		if st, err := os.Stat(f); err == nil {
			a.File, a.Start, a.Offset = f, st.Size(), st.Size()
		}
	}
	if s.Resume {
		for _, t := range herdrTerms(ctx, s.Card) {
			if t.Labels[labelSess] != s.Session || !t.is("idle", "done") {
				continue
			}
			if hc(ctx, "terminal.label", map[string]any{"terminal": t.Address, "labels": map[string]string{labelRun: s.ID}}, nil) != nil {
				continue
			}
			if err := hc(ctx, "terminal.send", map[string]any{"terminal": t.Address, "text": s.Prompt}, nil); err != nil {
				return failed("failed", err)
			}
			a.Terminal, a.Turn = t.Address, t.Turn
			return a, Event{}
		}
	}
	herdrEnd(ctx, s.Card)
	bin := HarnessPath(s.Harness)
	if bin == "" {
		return failed("not_installed", nil)
	}
	vars := map[string]string{}
	for _, kv := range append(harnessEnv(bin, r.strip), env...) {
		k, v, _ := strings.Cut(kv, "=")
		// What a terminal says about itself is hc's to say.
		if k == "PATH" || strings.HasPrefix(k, "ORBIT_APPROVE_") {
			vars[k] = v
		}
	}
	id, made := space(ctx, w)
	tab := "orbit-" + s.Card
	argv := append(append([]string{bin}, herdrArgs(w, s, extra)...), "--", s.Prompt)
	ask := map[string]any{
		"argv": argv, "cwd": dir, "env": vars, "keep": true, "no_notify": true, "no_parent": true,
		"labels": map[string]string{"herdr.space": id, "herdr.tab": tab, "herdr.seen": "0", labelCard: s.Card, labelRun: s.ID, labelSess: s.Session},
	}
	if name := slug(s.Title, 24); name != "" {
		ask["name"] = name + "-" + strings.ToLower(notSlug.ReplaceAllString(strings.ToLower(s.ID[2:8]), "0"))
	}
	var t hcTerm
	err := hc(ctx, "terminal.run", ask, &t)
	var refused *hcError
	if errors.As(err, &refused) && refused.Data.Kind == "name_taken" {
		delete(ask, "name")
		err = hc(ctx, "terminal.run", ask, &t)
	}
	if err != nil {
		return failed("failed", err)
	}
	a.Terminal = t.Address
	say(Event{Kind: "note", Code: "in_herdr", Text: t.Address})
	// The window needs a moment to show a space it did not know.
	go func() {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
		defer cancel()
		time.Sleep(1500 * time.Millisecond)
		if made {
			herdrApp(ctx, "space.rename", map[string]any{"id": id, "name": w.ID})
		}
		if s.Title != "" {
			herdrApp(ctx, "tab.rename", map[string]any{"id": tab, "name": cut(s.Title, 60)})
		}
	}()
	return a, Event{}
}

// attend follows a session until its turn is over.
func (r *Runner) attend(ctx context.Context, a *attached, say, beat func(Event)) Event {
	log := &sessionLog{emit: func(Event) {}}
	// After a new start of orbit-link: what was told before is read again, and not told again.
	for at := a.Start; at < a.Offset; {
		next := log.read(a.File, at, a.Offset)
		if next == at {
			break
		}
		at = next
	}
	log.emit = func(e Event) { beat(e); say(e) }
	began, calm, asking, trusted, started := time.Now(), 0, "", false, false
	answer := func() {
		if asking != "" {
			e := Event{Kind: "answered", Ask: asking, OK: true}
			beat(e)
			say(e)
			asking = ""
		}
	}
	// What is still going on in the terminal is stopped there, and the terminal stays open.
	defer func() {
		if ctx.Err() != nil && !r.leaving() {
			rest, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
			defer cancel()
			_ = hc(rest, "terminal.interrupt", map[string]any{"terminal": a.Terminal, "timeout": 5}, nil)
		}
	}()
	misses := 0
	for {
		select {
		case <-ctx.Done():
			return Event{Code: "stopped", Session: a.Spec.Session}
		case <-time.After(herdrPoll):
		}
		if a.File == "" {
			a.File, _ = sessionFile(a.Spec.Session)
		}
		if n := log.read(a.File, a.Offset, 0); n != a.Offset {
			a.Offset = n
			r.remember(a)
			beat(Event{})
		}
		t, err := herdrGet(ctx, a.Terminal)
		if ctx.Err() != nil {
			continue
		}
		if err != nil {
			var gone *hcError
			if misses++; errors.As(err, &gone) || misses > 40 {
				return Event{Code: "herdr_closed", Session: a.Spec.Session}
			}
			continue // the core is being updated: its terminals go on
		}
		misses = 0
		if t.State != "live" {
			if t.ExitCode != nil && *t.ExitCode != 0 && !started {
				return Event{Code: "failed", Text: screen(ctx, a.Terminal), Session: a.Spec.Session}
			}
			return Event{Code: "herdr_closed", Session: a.Spec.Session}
		}
		started = started || t.Turn > a.Turn || t.is("working")
		if !t.is("blocked") {
			answer()
		}
		switch {
		case t.is("working"):
			calm = 0
		case t.is("blocked") && !trusted && trustAsk.MatchString(t.Status.Msg):
			// The owner named this folder in link.json. A run without Herdr does not ask either.
			trusted = true
			_ = hc(ctx, "terminal.keys", map[string]any{"terminal": a.Terminal, "keys": []string{"down", "enter"}}, nil)
		case t.is("blocked") && t.Status.Kind == "auth":
			return Event{Code: "auth", Text: cut(t.Status.Msg, 500), Session: a.Spec.Session}
		case t.is("blocked"):
			// The hook may be asking in Orbit already; then the gate has said so.
			if asking == "" && !r.asked(a.ID) && time.Since(began) > 2*herdrPoll {
				asking = "a_" + randomHex()[:12]
				e := Event{Kind: "ask", Ask: asking, Tool: herdrSaid, Text: cut(t.Status.Msg, 500)}
				beat(e)
				say(e)
			}
		case t.is("error"):
			return Event{Code: "failed", Text: cut(t.Status.Msg, 2000), Session: a.Spec.Session}
		case t.is("idle", "done") && t.Turn > a.Turn && log.over:
			// Twice the same: a short rest between two steps is not the end.
			if calm++; calm > herdrQuiet {
				end := ending(true, "", a.Spec.Session, log.last, nil)
				end.Usage = log.usage()
				return end
			}
		case !started && time.Since(began) > herdrBoot:
			if t.Status != nil {
				return Event{Code: "no_result", Text: screen(ctx, a.Terminal), Session: a.Spec.Session}
			}
			// A first start can wait for an answer that it does not report.
			if asking == "" {
				asking = "a_" + randomHex()[:12]
				e := Event{Kind: "ask", Ask: asking, Tool: herdrSaid, Text: screen(ctx, a.Terminal)}
				beat(e)
				say(e)
			}
		}
	}
}

// asked says whether the gate of a run waits for the owner right now.
func (r *Runner) asked(run string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	g := r.gates[run]
	return g != nil && len(g.pending) > 0
}

// screen is the end of what stands in a terminal.
func screen(ctx context.Context, address string) string {
	var out struct {
		Text string `json:"text"`
	}
	if hc(ctx, "terminal.read", map[string]any{"terminal": address}, &out) != nil {
		return ""
	}
	var lines []string
	for _, l := range strings.Split(out.Text, "\n") {
		if l = strings.TrimSpace(l); l != "" && !strings.HasPrefix(l, "──") {
			lines = append(lines, l)
		}
	}
	return cut(strings.Join(lines[max(0, len(lines)-20):], "\n"), 1500)
}

// sessionFile is where Claude Code writes down a session.
func sessionFile(session string) (string, bool) {
	if !uuidRe.MatchString(session) {
		return "", false
	}
	dir := os.Getenv("CLAUDE_CONFIG_DIR")
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", false
		}
		dir = filepath.Join(home, ".claude")
	}
	found, _ := filepath.Glob(filepath.Join(dir, "projects", "*", session+".jsonl"))
	if len(found) == 0 {
		return "", false
	}
	return found[0], true
}

// sessionLog turns the session file of Claude Code into events, one answer at a time.
type sessionLog struct {
	emit func(Event)
	last string // the newest answer
	over bool   // the newest answer ended its turn
	used map[string]tokens
}

// read takes the whole lines after offset, up to end unless that is 0, and says where the next
// ones start.
func (l *sessionLog) read(file string, offset, end int64) int64 {
	if file == "" {
		return offset
	}
	f, err := os.Open(file)
	if err != nil {
		return offset
	}
	defer f.Close()
	if _, err := f.Seek(offset, io.SeekStart); err != nil {
		return offset
	}
	in := bufio.NewReaderSize(f, 64*1024)
	for {
		line, err := in.ReadBytes('\n')
		if err != nil {
			return offset // half a line is read again when it is whole
		}
		offset += int64(len(line))
		l.line(line)
		if end > 0 && offset >= end {
			return offset
		}
	}
}

func (l *sessionLog) line(b []byte) {
	var m struct {
		Type    string `json:"type"`
		Side    bool   `json:"isSidechain"`
		Message struct {
			ID      string          `json:"id"`
			Stop    string          `json:"stop_reason"`
			Content json.RawMessage `json:"content"`
			Usage   tokens          `json:"usage"`
		} `json:"message"`
	}
	if json.Unmarshal(b, &m) != nil || m.Side {
		return
	}
	if m.Type == "user" {
		l.over = false
		return
	}
	if m.Type != "assistant" {
		return
	}
	if l.used == nil {
		l.used = map[string]tokens{}
	}
	l.used[m.Message.ID] = m.Message.Usage
	l.over = m.Message.Stop != "" && m.Message.Stop != "tool_use" && m.Message.Stop != "pause_turn"
	var blocks []struct {
		Type  string         `json:"type"`
		Text  string         `json:"text"`
		Name  string         `json:"name"`
		Input map[string]any `json:"input"`
	}
	if json.Unmarshal(m.Message.Content, &blocks) != nil {
		return
	}
	for _, c := range blocks {
		switch {
		case c.Type == "text" && strings.TrimSpace(c.Text) != "":
			l.last = c.Text
			l.emit(Event{Kind: "text", Text: "\n" + c.Text})
		case c.Type == "tool_use" && c.Name == "TodoWrite" && steps(c.Input["todos"]) != nil:
			l.emit(Event{Kind: "plan", Steps: steps(c.Input["todos"])})
		case c.Type == "tool_use" && c.Name != "mcp__"+runServer+"__progress":
			l.emit(Event{Kind: "tool", Tool: c.Name, Text: about(c.Input)})
		}
	}
}

func (l *sessionLog) usage() *Usage {
	sum := tokens{}
	for t := range maps.Values(l.used) {
		sum.In, sum.Out, sum.Created, sum.Read = sum.In+t.In, sum.Out+t.Out, sum.Created+t.Created, sum.Read+t.Read
	}
	return sum.usage(len(l.used), 0)
}

// moved refuses to keep work that changed after its run ended, whether the terminal is still
// there or not, and whoever changed it: nothing is kept unseen.
func (r *Runner) moved(ctx context.Context, w Workspace, card string) error {
	if herdrBusy(ctx, card) {
		return &Error{Code: "herdr_working"}
	}
	t, ok := r.trees.load(w.ID, card)
	if !ok {
		return nil
	}
	run := t.Branch[strings.LastIndexByte(t.Branch, '/')+1:]
	seen, err := r.trees.git.run(ctx, t.Repo, "rev-parse", "--verify", "--quiet", fmt.Sprintf("refs/orbit/run/%s/%s^{tree}", card, run))
	if err != nil {
		return nil
	}
	if err := r.trees.stage(ctx, t); err != nil {
		return &Error{Code: "server_failed"}
	}
	now, err := r.trees.git.in(ctx, t, "write-tree")
	if err != nil {
		return &Error{Code: "server_failed"}
	}
	if strings.TrimSpace(now) != strings.TrimSpace(seen) {
		return &Error{Code: "changed_since"}
	}
	return nil
}
