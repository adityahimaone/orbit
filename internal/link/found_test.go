package link

import (
	"maps"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type memory map[string]string

func (m memory) Get(n string) (string, bool, error) { v, ok := m[n]; return v, ok, nil }
func (m memory) Set(n, v string) error              { m[n] = v; return nil }

func settings(t *testing.T, name, text string) []Found {
	t.Helper()
	file := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
	found, err := Look(file)
	if err != nil {
		t.Fatal(err)
	}
	return found
}

const claude = `{"numStartups":3,"mcpServers":{
 "Linear":{"type":"http","url":"https://mcp.linear.app/mcp"},
 "ctx":{"type":"http","url":"https://mcp.context7.com/mcp?a=hidden1","headers":{"CONTEXT7_API_KEY":"hidden2"}},
 "files":{"command":"npx","args":["-y","files-mcp@1.0.0"],"env":{"FILES_KEY":"hidden3"}},
 "loose":{"command":"npx","args":["-y","loose-mcp"]},
 "bw":{"command":"npx","args":["@bitwarden/mcp-server@1.0.0"]},
 "sentry":{"command":"npx","args":["mcp-remote","https://mcp.sentry.dev/mcp","--header","Authorization: Bearer hidden4"]}},
 "projects":{"/work":{"mcpServers":{"Local notes":{"url":"http://127.0.0.1:8787/mcp"},"files":{"command":"other"}}}}}`

func TestLookSaysWhereEachServerBelongs(t *testing.T) {
	got := map[string]Found{}
	for _, f := range settings(t, "claude.json", claude) {
		got[f.Name] = f
	}
	if len(got) != 7 || got["linear"].Remote != "https://mcp.linear.app/mcp" || got["sentry"].Remote != "https://mcp.sentry.dev/mcp" || got["sentry"].Keys[0] != "Authorization" {
		t.Fatalf("%+v", got)
	}
	if c := got["ctx"]; c.Remote != "https://mcp.context7.com/mcp" || strings.Join(c.Keys, ",") != "CONTEXT7_API_KEY,a" {
		t.Errorf("%+v", c)
	}
	if f := got["files"]; f.Problem != "" || f.Server.Command[0] != "npx" || f.Server.Secrets[0] != "FILES_KEY" || len(f.Server.Env) != 0 {
		t.Errorf("%+v", f)
	}
	if n := got["local-notes"]; n.Problem != "" || n.Server.URL != "http://127.0.0.1:8787/mcp" {
		t.Errorf("%+v", n)
	}
	if !strings.Contains(got["loose"].Problem, "exact version") || !strings.Contains(got["bw"].Problem, "never shared") {
		t.Errorf("%q %q", got["loose"].Problem, got["bw"].Problem)
	}
}

func TestLookReadsCodex(t *testing.T) {
	found := settings(t, "config.toml", `model = "x"
[mcp_servers.docs]
url = "https://docs.example.dev/mcp"
[mcp_servers."my files"]
command = "npx"
args = ["-y", "files-mcp@1.0.0"]
[mcp_servers."my files".env]
KEY = 'C:\x'
[other]
command = "no"
`)
	if len(found) != 2 || found[0].Remote != "https://docs.example.dev/mcp" || found[1].Name != "my-files" || found[1].Server.Secrets[0] != "KEY" || found[1].values["KEY"] != `C:\x` {
		t.Fatalf("%+v", found)
	}
}

func TestBrokenSettingsAreNotQuoted(t *testing.T) {
	file := filepath.Join(t.TempDir(), "x.json")
	_ = os.WriteFile(file, []byte(`{"mcpServers": hidden`), 0o600)
	if _, err := Look(file); err == nil || strings.Contains(err.Error(), "hid") {
		t.Fatal(err)
	}
}

func TestImport(t *testing.T) {
	p := Places{Config: filepath.Join(t.TempDir(), "new", "link.json")}
	store := memory{}
	found := settings(t, "claude.json", claude)
	did, err := Import(p, store, found)
	if err != nil || !maps.Equal(did, map[string]string{"files": "added", "local-notes": "added"}) || store["FILES_KEY"] != "hidden3" {
		t.Fatal(did, store, err)
	}
	b, _ := os.ReadFile(p.Config)
	if strings.Contains(string(b), "hidden") {
		t.Fatal("a value ended up in the file")
	}
	if did, err = Import(p, store, found); err != nil || did["files"] != "already in link.json" {
		t.Fatal(did, err)
	}
	other := settings(t, "o.json", `{"mcpServers":{"two":{"command":"x","env":{"FILES_KEY":"different"}},"three":{"command":"x","env":{"REF":"${REF}"}}}}`)
	if did, err = Import(p, store, other); err != nil || !strings.Contains(did["two"], "FILES_KEY") || store["FILES_KEY"] != "hidden3" || did["three"] != "added" || store["REF"] != "" {
		t.Fatal(did, store, err)
	}
	list, err := Load(p.Config)
	if err != nil || len(list) != 3 {
		t.Fatal(list, err)
	}
	t.Setenv("ORBIT_URL", "https://o.dev")
	t.Setenv("FILES_KEY", "")
	missing, err := LoadSecrets(store, list)
	if err != nil || strings.Join(missing, ",") != "CF_ACCESS_CLIENT_ID,CF_ACCESS_CLIENT_SECRET,REF" || os.Getenv("FILES_KEY") != "hidden3" {
		t.Fatal(missing, err)
	}
}

func TestStore(t *testing.T) {
	if !Desktop {
		t.Skip("this system has no store")
	}
	s := Store(Places{Config: filepath.Join(t.TempDir(), "link.json")})
	name := "ORBIT_LINK_TEST"
	if _, ok, err := s.Get(name + "_NONE"); ok || err != nil {
		t.Fatal(ok, err)
	}
	for _, v := range []string{`a "b" \ $c é`, "second"} {
		if err := s.Set(name, v); err != nil {
			t.Fatal(err)
		}
		if got, ok, err := s.Get(name); got != v || !ok || err != nil {
			t.Fatalf("%q %v %v", got, ok, err)
		}
	}
}

func TestWrap(t *testing.T) {
	for v, plain := range map[string]bool{"token-1": true, `a "b" \ $c`: true, "6869": true, "é": false, "a\tb": false, "base64:x": false} {
		w := wrap(v)
		got, err := unwrap(w)
		if got != v || err != nil || (w == v) != plain {
			t.Errorf("%q: %q %q %v", v, w, got, err)
		}
	}
}
