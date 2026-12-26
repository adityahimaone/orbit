package link

import (
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math/big"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

const (
	testOrigin = "https://orbit.example.com"
	oldText    = `{"servers":[{"name":"notes","url":"https://notes.example.com/mcp","tools":["search_*"]}]}`
	fewerText  = `{"servers":[]}`
	moreText   = `{"servers":[],"terminals":[{"id":"tokyo","device":"tokyo","ssh":"orbit@tokyo"}]}`
)

// device is a passkey of the owner. The fields change what it signs.
type device struct {
	key    *ecdsa.PrivateKey
	origin string
	kind   string
	flags  byte
	site   string
}

func newDevice(t *testing.T) *device {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return &device{key, testOrigin, "webauthn.get", 5, "orbit.example.com"}
}

func (d *device) public(t *testing.T) Passkey {
	b, err := d.key.PublicKey.Bytes()
	if err != nil {
		t.Fatal(err)
	}
	return Passkey{ID: "pk1", Label: "Mac", Kty: "EC", X: b64.EncodeToString(b[1:33]), Y: b64.EncodeToString(b[33:])}
}

func (d *device) sign(challenge []byte) *Assertion {
	client := fmt.Sprintf(`{"type":%q,"challenge":%q,"origin":%q,"crossOrigin":false}`, d.kind, b64.EncodeToString(challenge), d.origin)
	site := sha256.Sum256([]byte(d.site))
	data := append(site[:], d.flags, 0, 0, 0, 0)
	hash := sha256.Sum256([]byte(client))
	digest := sha256.Sum256(append(slices.Clone(data), hash[:]...))
	sig, _ := ecdsa.SignASN1(rand.Reader, d.key, digest[:])
	return &Assertion{"pk1", b64.EncodeToString([]byte(client)), b64.EncodeToString(data), b64.EncodeToString(sig)}
}

func newEditor(t *testing.T, direct bool) (*Editor, *device, Places) {
	dir := t.TempDir()
	p := Places{Key: filepath.Join(dir, "key"), Config: filepath.Join(dir, "link.json"), Owner: filepath.Join(dir, "owner.json")}
	if err := os.WriteFile(p.Config, []byte(oldText), 0o600); err != nil {
		t.Fatal(err)
	}
	d := newDevice(t)
	if _, err := Allow(p, Owner{Origin: testOrigin, Keys: []Passkey{d.public(t)}, Direct: direct}); err != nil {
		t.Fatal(err)
	}
	return NewEditor(p, testOrigin+"/", "PUB"), d, p
}

// ready opens the file and prepares a change, up to the signature.
func ready(t *testing.T, e *Editor, text string) (Edit, map[string]any) {
	t.Helper()
	o, err := e.Do("open", Edit{})
	if err != nil {
		t.Fatal(err)
	}
	m := Edit{Visit: o["visit"].(string), Base: o["hash"].(string), Text: text}
	p, err := e.Do("plan", m)
	if err != nil {
		t.Fatal(err)
	}
	if n, ok := p["nonce"].(string); ok {
		m.Nonce = n
	}
	return m, p
}

func (d *device) confirm(m Edit) Edit {
	m.Proof = d.sign(Challenge("PUB", m.Nonce, m.Base, hashOf([]byte(m.Text))))
	return m
}

func content(t *testing.T, file string) string {
	t.Helper()
	b, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestSignedChangeIsWrittenAndCanBeUndone(t *testing.T) {
	e, d, p := newEditor(t, true)
	m, plan := ready(t, e, moreText)
	if plan["waits"] != false {
		t.Fatal(plan)
	}
	m = d.confirm(m)
	res, err := e.Do("save", m)
	if err != nil || res["state"] != "saved" || content(t, p.Config) != moreText {
		t.Fatal(res, err, content(t, p.Config))
	}
	if st, _ := os.Stat(p.Config); !windows && st.Mode().Perm() != 0o600 {
		t.Fatal(st.Mode())
	}
	if _, err := e.Do("save", m); code(err) != "config_expired" {
		t.Fatal("the same signature worked twice", err)
	}
	old, err := e.Do("old", Edit{Visit: m.Visit, Name: Older(p.Config)[0]})
	if err != nil || old["text"] != oldText {
		t.Fatal(old, err)
	}
	if _, err := e.Do("old", Edit{Visit: m.Visit, Name: "../owner"}); err == nil {
		t.Fatal("read another file")
	}
	if _, err := Undo(p.Config); err != nil || content(t, p.Config) != oldText {
		t.Fatal(err, content(t, p.Config))
	}
}

func TestNothingChangesWithoutTheRightSignature(t *testing.T) {
	for name, spoil := range map[string]func(*Edit, *device){
		"no proof":           func(m *Edit, _ *device) { m.Proof = nil },
		"another passkey":    func(m *Edit, _ *device) { *m = newDevice(t).confirm(*m) },
		"unknown id":         func(m *Edit, _ *device) { m.Proof.ID = "pk2" },
		"other text":         func(m *Edit, _ *device) { m.Text = fewerText },
		"signed other text":  func(m *Edit, d *device) { x := *m; x.Text = fewerText; m.Proof = d.confirm(x).Proof },
		"signed older base":  func(m *Edit, d *device) { x := *m; x.Base = "0"; m.Proof = d.confirm(x).Proof },
		"other nonce":        func(m *Edit, d *device) { m.Nonce = "n"; *m = d.confirm(*m) },
		"for other computer": func(m *Edit, d *device) { m.Proof = d.sign(Challenge("ELSE", m.Nonce, m.Base, hashOf([]byte(m.Text)))) },
		"login signature":    func(m *Edit, d *device) { m.Proof = d.sign([]byte("a login")) },
		"other site":         func(m *Edit, d *device) { d.origin = "https://evil.example"; *m = d.confirm(*m) },
		"other site id":      func(m *Edit, d *device) { d.site = "evil.example"; *m = d.confirm(*m) },
		"registration":       func(m *Edit, d *device) { d.kind = "webauthn.create"; *m = d.confirm(*m) },
		"owner not verified": func(m *Edit, d *device) { d.flags = 1; *m = d.confirm(*m) },
		"broken signature":   func(m *Edit, _ *device) { m.Proof.Signature = "AAAA" },
		"short data":         func(m *Edit, _ *device) { m.Proof.AuthenticatorData = "AAAA" },
		"no visit":           func(m *Edit, _ *device) { m.Visit = "x" },
	} {
		e, d, p := newEditor(t, true)
		m, _ := ready(t, e, moreText)
		m = d.confirm(m)
		good := m
		proof := *m.Proof
		good.Proof = &proof
		spoil(&m, d)
		if res, err := e.Do("save", m); err == nil {
			t.Errorf("%s: %v", name, res)
		}
		// A failed try uses the plan up, unless it never reached it.
		if _, err := e.Do("save", good); err == nil && name != "no visit" {
			t.Errorf("%s: the plan was still good", name)
		}
		if name != "no visit" && content(t, p.Config) != oldText {
			t.Errorf("%s: the file changed", name)
		}
	}
}

func TestStaleEditsAreRefused(t *testing.T) {
	e, d, p := newEditor(t, true)
	m, _ := ready(t, e, moreText)
	m = d.confirm(m)
	if err := os.WriteFile(p.Config, []byte(fewerText), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Do("save", m); code(err) != "config_changed" {
		t.Fatal(err)
	}
	if _, err := e.Do("plan", m); code(err) != "config_changed" {
		t.Fatal(err)
	}
	m, _ = ready(t, e, moreText)
	e.plan.until = time.Now().Add(-time.Second)
	if _, err := e.Do("save", d.confirm(m)); code(err) != "config_expired" {
		t.Fatal(err)
	}
}

func TestOpeningChangesWaitForTheComputer(t *testing.T) {
	e, d, p := newEditor(t, false)
	m, plan := ready(t, e, moreText)
	if plan["waits"] != true {
		t.Fatal(plan)
	}
	res, err := e.Do("save", d.confirm(m))
	if err != nil || res["state"] != "waiting" || content(t, p.Config) != oldText {
		t.Fatal(res, err)
	}
	changes, apply, err := Waiting(p.Config)
	if err != nil || len(changes) != 2 || changes[1].After.(Terminal).SSH != "orbit@tokyo" {
		t.Fatal(changes, err)
	}
	if err := apply(); err != nil || content(t, p.Config) != moreText {
		t.Fatal(err)
	}
	if _, _, err := Waiting(p.Config); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal(err)
	}
	// Taking something away needs no second yes.
	m, _ = ready(t, e, fewerText)
	if res, err := e.Do("save", d.confirm(m)); err != nil || res["state"] != "saved" {
		t.Fatal(res, err)
	}
}

func TestInvalidTextIsExplained(t *testing.T) {
	e, _, _ := newEditor(t, true)
	for text, want := range map[string]string{
		`{`:                 "EOF",
		`{"servers":[]} {}`: "after the last",
		`{"shell":"bash"}`:  "unknown field",
		`{"servers":[{"name":"x","command":["npx","y"],"tools":["*"]}]}`:         "exact version",
		`{"servers":[],"terminals":[{"id":"o","device":"o","ssh":"me@fast-8"}]}`: "office",
	} {
		_, p := ready(t, e, text)
		if s, _ := p["problem"].(string); !strings.Contains(s, want) {
			t.Errorf("%s: %v", text, p)
		}
	}
}

func TestOwnerDecidesHere(t *testing.T) {
	e, _, p := newEditor(t, true)
	if s := e.State(); s != "direct" {
		t.Fatal(s)
	}
	if s := NewEditor(p, "https://other.example", "PUB").State(); s != "" {
		t.Fatal("another Orbit", s)
	}
	if !windows {
		_ = os.Chmod(p.Owner, 0o666)
		if s := e.State(); s != "" {
			t.Fatal("anybody can change owner.json", s)
		}
	}
	if err := os.Remove(p.Owner); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Do("open", Edit{}); code(err) != "config_off" || e.State() != "" {
		t.Fatal(err)
	}
	// The code from Orbit can not choose the mode.
	code := b64.EncodeToString(raw(Owner{Origin: testOrigin, Keys: []Passkey{newDevice(t).public(t)}, Direct: true}))
	if o, err := ParseCode(code); err != nil || o.Direct {
		t.Fatal(o, err)
	}
	for _, bad := range []string{"", "x", b64.EncodeToString([]byte(`{"origin":"https://a.b","keys":[]}`)), b64.EncodeToString([]byte(`{"origin":"http://a.b","keys":[{"id":"a","kty":"EC"}]}`))} {
		if _, err := ParseCode(bad); err == nil {
			t.Errorf("took %q", bad)
		}
	}
}

func TestOtherKindsOfPasskey(t *testing.T) {
	client := []byte(`{"type":"webauthn.get","challenge":"` + b64.EncodeToString([]byte("c")) + `","origin":"` + testOrigin + `"}`)
	site := sha256.Sum256([]byte("orbit.example.com"))
	data := append(site[:], 5, 0, 0, 0, 0)
	hash := sha256.Sum256(client)
	signed := append(slices.Clone(data), hash[:]...)
	digest := sha256.Sum256(signed)
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	r, _ := rsa.GenerateKey(rand.Reader, 2048)
	rsig, _ := rsa.SignPKCS1v15(rand.Reader, r, crypto.SHA256, digest[:])
	for _, c := range []struct {
		key Passkey
		sig []byte
	}{
		{Passkey{ID: "a", Kty: "OKP", X: b64.EncodeToString(pub)}, ed25519.Sign(priv, signed)},
		{Passkey{ID: "a", Kty: "RSA", N: b64.EncodeToString(r.N.Bytes()), E: b64.EncodeToString(big.NewInt(int64(r.E)).Bytes())}, rsig},
	} {
		o := Owner{Origin: testOrigin, Keys: []Passkey{c.key}}
		a := Assertion{"a", b64.EncodeToString(client), b64.EncodeToString(data), b64.EncodeToString(c.sig)}
		if err := errors.Join(o.check(), o.verify([]byte("c"), a)); err != nil {
			t.Error(c.key.Kty, err)
		}
		a.Signature = b64.EncodeToString(make([]byte, len(c.sig)))
		if o.verify([]byte("c"), a) == nil {
			t.Error(c.key.Kty, "took an empty signature")
		}
	}
}

func TestCompareKnowsWhatOpensMore(t *testing.T) {
	s := func(tools ...string) Server { return Server{Name: "n", Command: []string{"/bin/n"}, Tools: tools} }
	w := func(perm string, h ...string) *Runs {
		return &Runs{Workspaces: []Workspace{{ID: "w", Path: "/w", Harness: h, Permission: perm}}}
	}
	off := false
	for name, c := range map[string]struct {
		a, b  File
		n     int
		opens bool
	}{
		"same":            {File{Servers: []Server{s("a")}}, File{Servers: []Server{s("a")}}, 0, false},
		"fewer tools":     {File{Servers: []Server{s("a", "b")}}, File{Servers: []Server{s("a")}}, 1, false},
		"covered tool":    {File{Servers: []Server{s("get_*")}}, File{Servers: []Server{s("get_note")}}, 1, false},
		"new tool":        {File{Servers: []Server{s("a")}}, File{Servers: []Server{s("a", "b")}}, 1, true},
		"new pattern":     {File{Servers: []Server{s("a*b")}}, File{Servers: []Server{s("a*")}}, 1, true},
		"server gone":     {File{Servers: []Server{s("a")}}, File{}, 1, false},
		"other command":   {File{Servers: []Server{s("a")}}, File{Servers: []Server{{Name: "n", Command: []string{"/bin/sh"}, Tools: []string{"a"}}}}, 1, true},
		"less permission": {File{Runs: w("full", "claude")}, File{Runs: w("plan", "claude")}, 1, false},
		"more permission": {File{Runs: w("default", "claude")}, File{Runs: w("full", "claude")}, 1, true},
		"more harnesses":  {File{Runs: w("plan", "claude")}, File{Runs: w("plan", "claude", "dsh")}, 1, true},
		"runs on":         {File{}, File{Runs: w("plan", "claude")}, 1, true},
		"runs off":        {File{Runs: w("plan", "claude")}, File{}, 1, false},
		"metrics off":     {File{}, File{Metrics: &off}, 1, false},
		"terminal moved":  {File{Terminals: []Terminal{{"t", "a", "a"}}}, File{Terminals: []Terminal{{"t", "a", "b"}}}, 1, true},
		"less power":      {File{Power: []PowerTarget{{ID: "p", On: []string{"/x"}, Cut: []string{"/y"}}}}, File{Power: []PowerTarget{{ID: "p", On: []string{"/x"}}}}, 1, false},
		"other power":     {File{Power: []PowerTarget{{ID: "p", On: []string{"/x"}}}}, File{Power: []PowerTarget{{ID: "p", On: []string{"/y"}}}}, 1, true},
	} {
		got := Compare(c.a, c.b)
		if len(got) != c.n || slices.ContainsFunc(got, func(d Difference) bool { return d.Opens }) != c.opens {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

func TestReloadWaitsForValidFilesAndIdle(t *testing.T) {
	_, _, p := newEditor(t, true)
	stamp := Stamp(p)
	// Later than the first write also where the clock of the disk is coarse.
	set := func(text string, s int) {
		_ = os.WriteFile(p.Config, []byte(text), 0o600)
		at := time.Now().Add(time.Duration(s) * time.Second)
		_ = os.Chtimes(p.Config, at, at)
	}
	idle := func() bool { return true }
	set("{", 1)
	short, cancel := context.WithTimeout(t.Context(), 3*lookEvery+lookEvery/2)
	defer cancel()
	if Changed(short, p, stamp, idle) {
		t.Fatal("took a broken file")
	}
	set(fewerText, 2)
	if !Changed(t.Context(), p, stamp, idle) {
		t.Fatal("missed the change")
	}
}

func TestImportKeepsTheOtherParts(t *testing.T) {
	file := filepath.Join(t.TempDir(), "link.json")
	if err := os.WriteFile(file, []byte(moreText), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Import(Places{Config: file}, nil, nil); err != nil {
		t.Fatal(err)
	}
	var f File
	if err := json.Unmarshal([]byte(content(t, file)), &f); err != nil || len(f.Terminals) != 1 {
		t.Fatal(content(t, file))
	}
}

// Folder names are only told to who has the file open, and only while Orbit is allowed.
func TestFindingFoldersNeedsAnOpenFile(t *testing.T) {
	e, _, p := newEditor(t, true)
	t.Setenv("HOME", t.TempDir())
	t.Setenv("USERPROFILE", os.Getenv("HOME"))
	if _, err := e.Do("find", Edit{Visit: "x", Name: "~"}); code(err) != "config_expired" {
		t.Fatal(err)
	}
	o, err := e.Do("open", Edit{})
	if err != nil || o["find"] != true {
		t.Fatal(o, err)
	}
	m := Edit{Visit: o["visit"].(string), Name: "~"}
	if res, err := e.Do("find", m); err != nil || res["hidden"] != 0 {
		t.Fatal(res, err)
	}
	if err := os.Remove(p.Owner); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Do("find", m); code(err) != "config_off" {
		t.Fatal(err)
	}
}
