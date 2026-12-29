package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/adityahimaone/orbit/internal/link"
	"github.com/adityahimaone/orbit/internal/office"
)

// answers types what a person would.
type answers struct {
	t     *testing.T
	give  []string
	heard []string
}

func (a *answers) Say(text string) { a.heard = append(a.heard, text) }
func (a *answers) Ask(q string) (string, error) {
	a.heard = append(a.heard, q)
	if len(a.give) == 0 {
		a.t.Fatal("not expected: " + q)
	}
	v := a.give[0]
	a.give = a.give[1:]
	return v, nil
}
func (a *answers) Hidden(q string) (string, error) { return a.Ask(q) }

type memory map[string]string

func (m memory) Get(n string) (string, bool, error) { v, ok := m[n]; return v, ok, nil }
func (m memory) Set(n, v string) error              { m[n] = v; return nil }

var used = []string{"ORBIT_URL", "ORBIT_OFFICE_COMPANY", "ORBIT_OFFICE_TOKEN", "CF_ACCESS_CLIENT_ID", "CF_ACCESS_CLIENT_SECRET", "GITLAB_URL", "GITLAB_TOKEN", "TAIGA_BOARDS", "TAIGA_USERNAME", "TAIGA_PASSWORD", "ORBIT_OFFICE_TITLES", "ORBIT_OFFICE_VPN"}

func clean(t *testing.T) {
	for _, k := range used {
		t.Setenv(k, "")
	}
	t.Setenv("ORBIT_OFFICE_VPN", "0")
	t.Setenv("HOME", t.TempDir())
}

func fakes(t *testing.T) (orbit, tools *httptest.Server) {
	reply := func(w http.ResponseWriter, code int, v string) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(code)
		_, _ = io.WriteString(w, v)
	}
	tools = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v4/personal_access_tokens/self":
			reply(w, 200, map[string]string{"wide": `{"scopes":["api"]}`, "narrow": `{"scopes":["read_api"]}`}[r.Header.Get("Private-Token")])
		case "/api/v4/user":
			reply(w, 200, `{"id":5}`)
		case "/api/v1/auth":
			var b struct{ Password string }
			_ = json.NewDecoder(r.Body).Decode(&b)
			if b.Password != "right" {
				reply(w, 400, `{}`)
				return
			}
			reply(w, 200, `{"id":7,"auth_token":"t"}`)
		case "/api/v1/projects":
			reply(w, 200, `[{"name":"One","slug":"one"},{"name":"Two","slug":"two"}]`)
		case "/api/v1/projects/by_slug":
			reply(w, 200, `{"id":1,"name":"One"}`)
		default:
			reply(w, 200, `[]`)
		}
	}))
	t.Cleanup(tools.Close)
	orbit = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("CF-Access-Client-Secret") != "door" {
			w.WriteHeader(http.StatusForbidden)
			_, _ = io.WriteString(w, "<html>")
			return
		}
		switch r.URL.Path {
		case "/api/agent/office/pair":
			var b struct{ Code string }
			if _ = json.NewDecoder(r.Body).Decode(&b); b.Code != "ABCD" {
				reply(w, 403, `{"error":"office_code"}`)
				return
			}
			reply(w, 200, `{"company":"acme","token":"mine"}`)
		case "/api/agent/office/hello":
			if r.Header.Get("Authorization") != "Bearer mine" {
				reply(w, 401, `{"error":"unauthorized"}`)
				return
			}
			reply(w, 200, `{"plugins":{"gitlab":{"link":"`+tools.URL+`/users/me/activity"},"taiga":{"link":"`+tools.URL+`/project/one/kanban"}}}`)
		}
	}))
	t.Cleanup(orbit.Close)
	return orbit, tools
}

func local(s *httptest.Server) string { return strings.Replace(s.URL, "127.0.0.1", "localhost", 1) }

func TestOneCommandSetsEverythingUp(t *testing.T) {
	if link.Desktop {
		t.Skip("would write to the real Keychain")
	}
	clean(t)
	orbit, tools := fakes(t)
	env := filepath.Join(t.TempDir(), "sub", "office.env")
	you := &answers{t: t, give: []string{"id", "door", "wide", "narrow", "me", "wrong", "me", "right", "1,2"}}
	if err := connect(context.Background(), env, []string{local(orbit), "ABCD"}, you); err != nil {
		t.Fatal(err, you.heard)
	}
	file, _ := os.ReadFile(env)
	for _, want := range []string{"ORBIT_OFFICE_COMPANY=acme", "ORBIT_OFFICE_TOKEN=mine", "GITLAB_TOKEN=narrow", "TAIGA_PASSWORD=right", "TAIGA_BOARDS=" + tools.URL + "/project/one," + tools.URL + "/project/two"} {
		if !strings.Contains(string(file), want+"\n") {
			t.Errorf("missing %s in %s", want, file)
		}
	}
	if info, _ := os.Stat(env); info.Mode().Perm() != 0o600 {
		t.Error("others can read the settings", info.Mode())
	}
	said := strings.Join(you.heard, "\n")
	if strings.Contains(said, "narrow") || strings.Contains(said, "right") || !strings.Contains(said, "can do more than read (api)") {
		t.Error(said)
	}
	// Again, with all of it in place: nothing is asked and nothing changes.
	if err := connect(context.Background(), env, nil, &answers{t: t}); err != nil {
		t.Fatal(err)
	}
	if again, _ := os.ReadFile(env); string(again) != string(file) {
		t.Errorf("changed: %s", again)
	}
}

func TestASetupMadeByHandGoesOnWorking(t *testing.T) {
	if link.Desktop {
		t.Skip("would write to the real Keychain")
	}
	clean(t)
	orbit, tools := fakes(t)
	env := filepath.Join(t.TempDir(), "office.env")
	old := "# mine\nORBIT_URL=" + local(orbit) + "\nORBIT_OFFICE_COMPANY=acme\nORBIT_OFFICE_TOKEN=mine\nCF_ACCESS_CLIENT_ID=id\nCF_ACCESS_CLIENT_SECRET=door\nTAIGA_USERNAME=me\nTAIGA_PASSWORD=right\nTAIGA_BOARDS=" + tools.URL + "/project/two/kanban?x=1\nGITLAB_URL=" + tools.URL + "/users/me\nGITLAB_TOKEN=narrow\nORBIT_OFFICE_TITLES=\n"
	if err := os.WriteFile(env, []byte(old), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := connect(context.Background(), env, nil, &answers{t: t}); err != nil {
		t.Fatal(err)
	}
	if now, _ := os.ReadFile(env); string(now) != old {
		t.Errorf("changed: %s", now)
	}
}

func TestWrongCodeAndWrongAccessSayWhatToDo(t *testing.T) {
	clean(t)
	orbit, _ := fakes(t)
	if _, _, err := (office.Orbit{URL: orbit.URL, AccessClientID: "x", AccessSecret: "door"}).Pair(context.Background(), "NOPE"); err != office.ErrCode {
		t.Error(err)
	}
	if _, _, err := (office.Orbit{URL: orbit.URL, AccessClientID: "x", AccessSecret: "old"}).Pair(context.Background(), "ABCD"); err != office.ErrAccess {
		t.Error(err)
	}
}

func TestTheTokenOfOrbitLinkOnlyGoesToItsOwnOrbit(t *testing.T) {
	if !same("orbit.example.com", "https://orbit.example.com/") || same("https://orbit.example.com", "https://orbit.example.com.evil.example") || same("", "") {
		t.Fatal("addresses are not compared by host")
	}
	if !link.Desktop {
		t.Skip("only a personal computer has the store of Orbit Link")
	}
	clean(t)
	old := store
	defer func() { store = old }()
	store = func() link.Secrets {
		return memory{link.OrbitURL: "https://orbit.example.com", link.AccessID: "id", link.AccessSecret: "door"}
	}
	if id, key, err := access("https://orbit.example.com"); id != "id" || key != "door" || err != nil {
		t.Error(id, err)
	}
	if id, _, _ := access("https://other.example.com"); id != "" {
		t.Error("the service token left for another address")
	}
}

type fake struct {
	kind  string
	err   error
	reads []bool
}

func (f *fake) Kind() string  { return f.kind }
func (*fake) Address() string { return "" }
func (f *fake) Read(_ context.Context, content bool) ([]office.Item, bool, error) {
	f.reads = append(f.reads, content)
	return []office.Item{{Section: "mr", Ref: "!1", Title: "Plan", Text: "Why"}}, false, f.err
}

func TestAllowingWordsReadsAgainAtOnce(t *testing.T) {
	allowed, steps, sent := false, map[string]string{}, []office.Report{}
	orbit := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/api/agent/office" {
			var in office.Report
			_ = json.NewDecoder(r.Body).Decode(&in)
			sent = append(sent, in)
			_, _ = io.WriteString(w, `{"ok":true}`)
			return
		}
		var in struct{ Steps map[string]string }
		_ = json.NewDecoder(r.Body).Decode(&in)
		steps = in.Steps
		out, _ := json.Marshal(map[string]any{"plugins": map[string]any{"gitlab": map[string]any{"content": allowed}, "taiga": map[string]any{"content": allowed}}})
		_, _ = w.Write(out)
	}))
	defer orbit.Close()
	source, way := &fake{kind: "gitlab"}, "no_vpn"
	w := &worker{orbit: office.Orbit{URL: orbit.URL}, sources: []office.Source{source}, step: func(context.Context, string) string { return way }, turns: map[string]*turn{}}
	round := func() {
		t.Helper()
		if err := w.round(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	if round(); len(sent) != 0 || steps["gitlab"] != "no_vpn" {
		t.Fatal("read without the VPN", steps)
	}
	way = "ready"
	if round(); len(sent) != 1 || (*sent[0].Items)[0].Title != "" || sent[0].Content || steps["taiga"] != "no_setup" {
		t.Fatalf("withheld: %+v, %v", sent, steps)
	}
	if round(); len(sent) != 1 {
		t.Fatal("read again too soon")
	}
	allowed = true
	if round(); len(sent) != 2 || (*sent[1].Items)[0].Title != "Plan" || (*sent[1].Items)[0].Text != "Why" || !sent[1].Content {
		t.Fatalf("not filled in: %+v", sent)
	}
	// A refused password rests, whatever is switched.
	source.err = office.ErrAuth
	w.turns["gitlab"].next = time.Time{}
	_ = w.round(context.Background())
	allowed = false
	if round(); len(source.reads) != 3 {
		t.Fatal("a refused sign-in was tried again", source.reads)
	}
	orbit.Close()
	if w.round(context.Background()) == nil || len(source.reads) != 3 {
		t.Fatal("read without knowing what may be sent")
	}
}
