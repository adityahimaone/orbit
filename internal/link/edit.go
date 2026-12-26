package link

// Changing link.json from Orbit. The owner allows it on this computer with "orbit-link manage",
// which also keeps the public half of their passkeys here. Each change is then signed by a
// passkey over exactly the new text, and this program checks that itself. So a stolen session,
// a copy of Orbit's database or a guessed PIN changes nothing here.

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// Edit is the part of a message that is about link.json.
type Edit struct {
	Visit string     `json:"visit,omitempty"`
	Name  string     `json:"name,omitempty"`
	Base  string     `json:"base,omitempty"`
	Text  string     `json:"text,omitempty"`
	Nonce string     `json:"nonce,omitempty"`
	Proof *Assertion `json:"proof,omitempty"`
}

const (
	visitFor  = 30 * time.Minute
	planFor   = 5 * time.Minute
	maxVisits = 4
	keepOld   = 10
	oldStamp  = "20060102T150405.000Z"
)

var (
	toolRe = regexp.MustCompile(`^[A-Za-z0-9_./-]+$`)
	oldRe  = regexp.MustCompile(`^\d{8}T\d{6}\.\d{3}Z$`)

	errEditOff     = &Error{Code: "config_off", Message: "this computer does not let Orbit change link.json"}
	errEditVisit   = &Error{Code: "config_expired", Message: "open link.json again"}
	errEditChanged = &Error{Code: "config_changed", Message: "link.json changed in the meantime"}
	errEditWrite   = &Error{Code: "config_readonly", Message: "link.json can not be written"}
)

type plan struct {
	nonce, base, hash string
	opens             bool
	until             time.Time
}

// Editor answers Orbit about link.json.
type Editor struct {
	places Places
	origin string // the address of Orbit this program is connected to
	public string // the key of this computer, so that a signature is only good here
	mu     sync.Mutex
	visits map[string]time.Time
	plan   *plan
}

func NewEditor(p Places, origin, public string) *Editor {
	return &Editor{places: p, origin: strings.TrimSuffix(origin, "/"), public: public, visits: map[string]time.Time{}}
}

func (e *Editor) owner() (Owner, error) {
	o, err := ReadOwner(e.places.Owner)
	if err == nil && o.Origin != e.origin {
		err = errors.New("owner.json is for another address of Orbit: run orbit-link manage again")
	}
	return o, err
}

// State is "" when Orbit may not change link.json, else "direct", "confirm" or "readonly".
func (e *Editor) State() string {
	o, err := e.owner()
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return ""
	case err != nil:
		slog.Warn("Orbit can not change link.json", "error", err)
		return ""
	case !writable(e.places.Config):
		return "readonly"
	case o.Direct:
		return "direct"
	}
	return "confirm"
}

// Challenge is what the passkey signs: this computer, this moment, the text it replaces and the
// new text.
func Challenge(public, nonce, base, hash string) []byte {
	h := sha256.Sum256([]byte("orbit-link-config-1\n" + public + "\n" + nonce + "\n" + base + "\n" + hash))
	return h[:]
}

func hashOf(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// Do handles one message. The owner file is read each time, so taking the right away works at once.
func (e *Editor) Do(action string, m Edit) (map[string]any, error) {
	o, err := e.owner()
	if err != nil {
		return nil, errEditOff
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	now := time.Now()
	for v, until := range e.visits {
		if now.After(until) {
			delete(e.visits, v)
		}
	}
	text, err := os.ReadFile(e.places.Config)
	if err != nil {
		return nil, err
	}
	if action == "open" {
		return e.open(o, text, now)
	}
	// Only who opened the file may ask what a change would do: the answer tells what is in it.
	if _, ok := e.visits[m.Visit]; !ok {
		return nil, errEditVisit
	}
	switch action {
	case "find":
		f, err := findRepos(m.Name)
		if err != nil {
			return nil, err
		}
		return map[string]any{"paths": f.Paths, "hidden": f.Hidden, "more": f.More}, nil
	case "old":
		if !oldRe.MatchString(m.Name) {
			return nil, errFailed
		}
		b, err := os.ReadFile(filepath.Join(oldDir(e.places.Config), m.Name+".json"))
		if err != nil {
			return nil, errFailed
		}
		return map[string]any{"text": string(b)}, nil
	case "plan":
		return e.prepare(o, text, m, now)
	case "save":
		return e.save(o, text, m, now)
	}
	return nil, errFailed
}

func (e *Editor) open(o Owner, text []byte, now time.Time) (map[string]any, error) {
	if len(text) > maxConfig {
		return nil, errLarge
	}
	if len(e.visits) >= maxVisits {
		clear(e.visits)
	}
	visit := rand.Text()
	e.visits[visit] = now.Add(visitFor)
	ids := []string{}
	for _, k := range o.Keys {
		ids = append(ids, k.ID)
	}
	res := map[string]any{"visit": visit, "text": string(text), "hash": hashOf(text), "direct": o.Direct, "writable": writable(e.places.Config), "keys": ids, "old": Older(e.places.Config), "waiting": false, "find": true}
	if c, err := Parse(text); err == nil {
		res["missing"] = missing(c)
	}
	if w, err := readWaiting(e.places.Config); err == nil && w.Base == hashOf(text) {
		res["waiting"] = true
	}
	return res, nil
}

// prepare says what a new text would change, before anything is signed.
func (e *Editor) prepare(o Owner, text []byte, m Edit, now time.Time) (map[string]any, error) {
	if m.Base != hashOf(text) {
		return nil, errEditChanged
	}
	after, err := Parse([]byte(m.Text))
	if err != nil {
		// What is wrong is for the owner to read, so it is an answer and not a failure.
		return map[string]any{"problem": err.Error()}, nil
	}
	changes := []Difference{{Part: "file", Kind: "changed", Opens: true}}
	// A file that was broken by hand can be repaired from Orbit, but nothing can be compared.
	if before, err := Parse(text); err == nil {
		changes = Compare(before, after)
	}
	opens := slices.ContainsFunc(changes, func(c Difference) bool { return c.Opens })
	e.plan = &plan{nonce: rand.Text(), base: m.Base, hash: hashOf([]byte(m.Text)), opens: opens, until: now.Add(planFor)}
	return map[string]any{"nonce": e.plan.nonce, "changes": changes, "missing": missing(after), "waits": opens && !o.Direct}, nil
}

func (e *Editor) save(o Owner, text []byte, m Edit, now time.Time) (map[string]any, error) {
	p := e.plan
	e.plan = nil // a signature works once, and so does a failed attempt
	if p == nil || m.Proof == nil || m.Nonce != p.nonce || now.After(p.until) {
		return nil, errEditVisit
	}
	if m.Base != p.base || hashOf(text) != p.base || hashOf([]byte(m.Text)) != p.hash {
		return nil, errEditChanged
	}
	if err := o.verify(Challenge(e.public, p.nonce, p.base, p.hash), *m.Proof); err != nil {
		slog.Warn("refused a change of link.json: the signature is not right")
		return nil, err
	}
	// Folders can disappear between the two steps.
	if _, err := Parse([]byte(m.Text)); err != nil {
		return nil, errEditChanged
	}
	if p.opens && !o.Direct {
		b, _ := json.Marshal(waiting{Base: p.base, Text: m.Text, At: now.Unix()})
		if err := replace(waitingFile(e.places.Config), b, e.places.Config); err != nil {
			slog.Error("could not keep the change", "error", err)
			return nil, errEditWrite
		}
		slog.Info("a change of link.json waits for: orbit-link approve")
		return map[string]any{"state": "waiting"}, nil
	}
	if err := write(e.places.Config, []byte(m.Text)); err != nil {
		slog.Error("could not write link.json", "error", err)
		return nil, errEditWrite
	}
	slog.Info("link.json was changed from Orbit", "passkey", m.Proof.ID[:min(8, len(m.Proof.ID))])
	return map[string]any{"state": "saved", "hash": p.hash}, nil
}

// missing names the secrets that servers want and this computer does not have.
func missing(c File) []string {
	out := []string{}
	for _, n := range SecretNames(c.Servers) {
		if os.Getenv(n) == "" && !slices.Contains(out, n) {
			out = append(out, n)
		}
	}
	return out
}

type waiting struct {
	Base string `json:"base"`
	Text string `json:"text"`
	At   int64  `json:"at"`
}

func waitingFile(config string) string { return config + ".waiting" }
func oldDir(config string) string      { return config + ".old" }

func readWaiting(config string) (waiting, error) {
	var w waiting
	b, err := os.ReadFile(waitingFile(config))
	if err == nil {
		err = json.Unmarshal(b, &w)
	}
	return w, err
}

// Waiting returns the changes that wait for a yes on this computer, and how to apply them.
func Waiting(config string) ([]Difference, func() error, error) {
	w, err := readWaiting(config)
	if err != nil {
		return nil, nil, err
	}
	text, err := os.ReadFile(config)
	if err != nil {
		return nil, nil, err
	}
	if hashOf(text) != w.Base {
		return nil, nil, errors.New("link.json changed after this was asked, so it no longer fits. Make the change in Orbit again")
	}
	after, err := Parse([]byte(w.Text))
	if err != nil {
		return nil, nil, err
	}
	before, err := Parse(text)
	if err != nil {
		return nil, nil, err
	}
	return Compare(before, after), func() error { return write(config, []byte(w.Text)) }, nil
}

// Discard drops what waits.
func Discard(config string) error { return os.Remove(waitingFile(config)) }

// Older names the versions before this one, newest first.
func Older(config string) []string {
	list := []string{}
	files, _ := os.ReadDir(oldDir(config))
	for _, f := range files {
		if name := strings.TrimSuffix(f.Name(), ".json"); oldRe.MatchString(name) {
			list = append(list, name)
		}
	}
	slices.Sort(list)
	slices.Reverse(list)
	return list
}

// Undo puts the newest older version back. The one it replaces becomes the newest older one.
func Undo(config string) (string, error) {
	list := Older(config)
	if len(list) == 0 {
		return "", errors.New("there is no older link.json")
	}
	b, err := os.ReadFile(filepath.Join(oldDir(config), list[0]+".json"))
	if err != nil {
		return "", err
	}
	if _, err := Parse(b); err != nil {
		return "", fmt.Errorf("the older link.json is not valid any more: %w", err)
	}
	return list[0], write(config, b)
}

// write keeps the version it replaces, and swaps the file in one step.
func write(config string, b []byte) error {
	// Root must not follow links that a service user can make.
	if user := foreign(config); user != "" {
		return fmt.Errorf("run this as the user of the file: sudo -u %s orbit-link ...", user)
	}
	old, err := os.ReadFile(config)
	if err != nil {
		return err
	}
	dir := oldDir(config)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if err := replace(filepath.Join(dir, time.Now().UTC().Format(oldStamp)+".json"), old, config); err != nil {
		return err
	}
	for i, name := range Older(config) {
		if i >= keepOld {
			_ = os.Remove(filepath.Join(dir, name+".json"))
		}
	}
	// A link from a folder with dotfiles stays a link.
	target, err := filepath.EvalSymlinks(config)
	if err != nil {
		return err
	}
	if err := replace(target, b, config); err != nil {
		return err
	}
	_ = os.Remove(waitingFile(config))
	return nil
}

// replace writes a file that only its owner can read, who is the owner of like.
func replace(file string, b []byte, like string) error {
	f, err := os.CreateTemp(filepath.Dir(file), ".link-*")
	if err != nil {
		return err
	}
	_, err = f.Write(b)
	err = errors.Join(err, f.Sync(), f.Close())
	if err == nil {
		err = sameOwner(f.Name(), like)
	}
	if err == nil {
		err = os.Rename(f.Name(), file)
	}
	if err != nil {
		_ = os.Remove(f.Name())
	}
	return err
}

func writable(config string) bool {
	for _, dir := range []string{filepath.Dir(config), realDir(config)} {
		f, err := os.CreateTemp(dir, ".link-*")
		if err != nil {
			return false
		}
		_ = f.Close()
		_ = os.Remove(f.Name())
	}
	return true
}

func realDir(config string) string {
	if t, err := filepath.EvalSymlinks(config); err == nil {
		return filepath.Dir(t)
	}
	return filepath.Dir(config)
}
