package link

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestPnpmLockScopes(t *testing.T) {
	lock := `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@a/ui':
        specifier: ^1
        version: 1.0.0(react@19.0.0)
    devDependencies:
      vitest:
        specifier: ^4
        version: 4.0.0

packages:

  '@a/ui@1.0.0':
    resolution: {integrity: x}
  deep@2.0.0:
    resolution: {integrity: x}
  vitest@4.0.0:
    resolution: {integrity: x}
  pool@1.0.0:
    resolution: {integrity: x}

snapshots:

  '@a/ui@1.0.0(react@19.0.0)':
    dependencies:
      deep: 2.0.0

  deep@2.0.0: {}

  vitest@4.0.0:
    dependencies:
      pool: 1.0.0

  pool@1.0.0: {}
`
	got := map[string]string{}
	for _, p := range pnpmLock([]byte(lock)) {
		got[p.name+"@"+p.version] = p.scope
	}
	want := map[string]string{"@a/ui@1.0.0": "runtime", "deep@2.0.0": "runtime", "vitest@4.0.0": "development", "pool@1.0.0": "development"}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s: %q, want %q (all: %v)", k, got[k], v, got)
		}
	}
}

func TestOtherLockfiles(t *testing.T) {
	npm := npmLock([]byte(`{"packages":{"":{"name":"x"},"node_modules/a":{"version":"1.0.0"},"node_modules/a/node_modules/@b/c":{"version":"2.0.0","dev":true},"node_modules/l":{"link":true}}}`))
	slices.SortFunc(npm, func(a, b pkg) int { return strings.Compare(a.name, b.name) })
	if !slices.Equal(npm, []pkg{{"npm", "@b/c", "2.0.0", "development"}, {"npm", "a", "1.0.0", "runtime"}}) {
		t.Error(npm)
	}
	cargo := cargoLock([]byte("[[package]]\nname = \"mine\"\nversion = \"0.1.0\"\n\n[[package]]\nname = \"serde\"\nversion = \"1.0.0\"\nsource = \"registry\"\n"))
	if !slices.Equal(cargo, []pkg{{"rust", "serde", "1.0.0", ""}}) {
		t.Error(cargo)
	}
	mod := goMod([]byte("module x\n\ngo 1.27\n\nrequire a.dev/b v1.2.3\nrequire (\n\tc.dev/d v0.1.0 // indirect\n)\nreplace e.dev/f => ../f\n"))
	if !slices.Equal(mod, []pkg{{"go", "a.dev/b", "1.2.3", ""}, {"go", "c.dev/d", "0.1.0", ""}}) {
		t.Error(mod)
	}
	if got := requirements([]byte("# x\nflask[async]==3.0.0 ; python_version>'3'\nloose>=1\n")); !slices.Equal(got, []pkg{{"pip", "flask", "3.0.0", ""}}) {
		t.Error(got)
	}
	if lockfile("web/node_modules/x/package-lock.json") != nil || lockfile("web/pnpm-lock.yaml") == nil {
		t.Error("vendored files are skipped")
	}
}

func TestVersionsAndScores(t *testing.T) {
	for _, c := range [][2]string{{"1.10.0", "1.9.9"}, {"1.0.0", "1.0.0-rc.1"}, {"2.0.0", "1.99"}} {
		if !newer(c[0], c[1]) || newer(c[1], c[0]) {
			t.Error(c)
		}
	}
	if v := cvss("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H"); v != 9.8 {
		t.Error(v)
	}
	if v := cvss("CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N"); v != 6.1 {
		t.Error(v)
	}
	if cvss("nonsense") != 0 {
		t.Error("an unreadable vector has no score")
	}
}

func TestHostReaders(t *testing.T) {
	apt := aptUpdates("Listing...\nopenssl/noble-security,noble-updates 3.0.2 amd64 [upgradable from: 3.0.1]\nvim/noble-updates 9.1 amd64 [upgradable from: 9.0]\n")
	if len(apt) != 1 || apt[0].Package != "openssl" || apt[0].Fix != "3.0.2" {
		t.Error(apt)
	}
	linux := sockets("linux", "LISTEN 0 128 0.0.0.0:22 0.0.0.0:* users:((\"sshd\",pid=1,fd=3))\nLISTEN 0 128 127.0.0.1:5432 0.0.0.0:*\nLISTEN 0 128 127.0.0.53%lo:53 0.0.0.0:*\nLISTEN 0 128 [::]:22 [::]:*\n")
	if len(linux) != 1 || linux[0].Title != "tcp/22 sshd" {
		t.Error(linux)
	}
	mac := sockets("darwin", "rapportd 1 a 8u IPv4 0x1 0t0 TCP *:49152 (LISTEN)\nnode 2 a 9u IPv4 0x2 0t0 TCP 127.0.0.1:3000 (LISTEN)\n")
	if len(mac) != 1 || mac[0].Port != 49152 {
		t.Error(mac)
	}
	win := sockets("windows", "  TCP    0.0.0.0:3389    0.0.0.0:0    LISTENING    4\n  TCP    [::1]:80    [::]:0    LISTENING    4\n")
	if len(win) != 1 || win[0].Port != 3389 {
		t.Error(win)
	}
}

func TestSSHLog(t *testing.T) {
	first, known := sshLog("Accepted publickey for me from 192.0.2.1 port 5 ssh2: x\n", nil)
	if len(first) != 0 || len(known) != 1 {
		t.Fatal("the first look only learns", first)
	}
	log := strings.Repeat("Invalid user admin from 198.51.100.7 port 1\n", 25) + "Accepted publickey for me from 203.0.113.9 port 5 ssh2: x\n"
	found, _ := sshLog(log, known)
	b, _ := json.Marshal(found)
	if len(found) != 2 || strings.Contains(string(b), "203.0.113") {
		t.Error("two findings and no address:", string(b))
	}
}

func TestLookFromOutside(t *testing.T) {
	open := func() int {
		l, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { l.Close() })
		return l.Addr().(*net.TCPAddr).Port
	}
	a, b := open(), open()
	r := lookFromOutside(context.Background(), Outside{Name: "vps", Address: "127.0.0.1", Expect: a, Ports: []int{a, b, 1}})
	if !r.OK || len(r.Findings) != 2 {
		t.Fatal(r)
	}
	if r := lookFromOutside(context.Background(), Outside{Name: "vps", Address: "127.0.0.1", Expect: 1}); r.OK || r.Error != "target_unreachable" {
		t.Fatal("an unreachable server is not a clean one", r)
	}
}

func TestScanConfig(t *testing.T) {
	for _, bad := range []string{
		`{}`, `{"repos":["me/app"]}`, `{"repos":["fast-8/app"],"token":"T"}`, `{"host":true,"every_hours":500}`,
		`{"outside":[{"name":"x","address":"taiga.fast-8.com"}]}`, `{"outside":[{"name":"x","address":"http://a"}]}`,
	} {
		if _, err := Parse([]byte(`{"servers":[],"scan":` + bad + `}`)); err == nil {
			t.Error("accepted", bad)
		}
	}
	f, err := Parse([]byte(`{"servers":[],"scan":{"host":true,"repos":["me/app"],"token":"ORBIT_SCAN_GITHUB_TOKEN"}}`))
	if err != nil || f.Scan.Hours != 24 || f.Scan.Gitleaks != "gitleaks" {
		t.Fatal(err)
	}
}

func TestUnpinned(t *testing.T) {
	w := "steps:\n  - uses: actions/checkout@v4\n  - uses: ./local\n    uses: \"a/b@0123456789012345678901234567890123456789\" # v1\n"
	if n := unpinned([]byte(w)); n != 1 {
		t.Error(n)
	}
}

// A repository on disk, a vulnerability database that knows one package, and the real
// gitleaks when it is installed.
func TestReadRepository(t *testing.T) {
	osv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/v1/querybatch":
			var in struct {
				Queries []struct{ Package map[string]string }
			}
			_ = json.NewDecoder(r.Body).Decode(&in)
			out := map[string]any{}
			var results []any
			for _, q := range in.Queries {
				var vulns []any
				if q.Package["name"] == "bad" {
					vulns = []any{map[string]string{"id": "RUSTSEC-1"}, map[string]string{"id": "GHSA-aaaa"}}
				}
				results = append(results, map[string]any{"vulns": vulns})
			}
			out["results"] = results
			_ = json.NewEncoder(w).Encode(out)
		case strings.HasPrefix(r.URL.Path, "/v1/vulns/"):
			id := strings.TrimPrefix(r.URL.Path, "/v1/vulns/")
			_, _ = w.Write([]byte(`{"id":"` + id + `","aliases":["CVE-2026-1","` + map[string]string{"RUSTSEC-1": "GHSA-aaaa", "GHSA-aaaa": "RUSTSEC-1"}[id] + `"],"summary":"Breaks","database_specific":{"severity":"HIGH"},
				"affected":[{"package":{"name":"bad","ecosystem":"npm"},"ranges":[{"type":"SEMVER","events":[{"introduced":"0"},{"fixed":"1.0.1"}]}]}]}`))
		default:
			_, _ = w.Write([]byte(`{"data":[{"cve":"CVE-2026-1","epss":"0.42"}]}`))
		}
	}))
	defer osv.Close()

	dir := t.TempDir()
	run := func(args ...string) {
		cmd := exec.Command("git", append([]string{"-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"}, args...)...)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatal(string(out))
		}
	}
	run("init", "-q")
	secret := "ghp_" + "n7Kq2Lm9Xc4Vb8Zr1Tg6Yh3Ju5Pd0Sa2Wf4E"
	for name, text := range map[string]string{
		"package-lock.json":        `{"packages":{"node_modules/bad":{"version":"1.0.0"}}}`,
		".github/workflows/ci.yml": "steps:\n  - uses: a/b@v1\n",
		"settings.py":              "github_token = \"" + secret + "\"\n",
	} {
		file := filepath.Join(dir, name)
		_ = os.MkdirAll(filepath.Dir(file), 0o700)
		if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	run("add", "-A")
	run("commit", "-qm", "x")

	s := NewScanner(ScanConfig{Gitleaks: "gitleaks"}, filepath.Join(t.TempDir(), "scan.json"), nil)
	s.intel.osv, s.intel.epss = osv.URL, osv.URL
	bin, leakErr := s.gitleaks(context.Background())
	got := map[string]Report{}
	s.read(context.Background(), "me/app", dir, []string{"CVE-2026-1"}, bin, leakErr, "", func(r Report) { got[r.Check] = r })

	deps := got["deps"]
	if !deps.OK || !deps.Complete || len(deps.Findings) != 1 {
		t.Fatalf("one vulnerability under two names is one finding: %+v", deps)
	}
	f := deps.Findings[0]
	if f.Advisory != "GHSA-aaaa" || f.Fix != "1.0.1" || !f.KEV || f.EPSS == nil || *f.EPSS != 0.42 || f.Key != "npm/bad/GHSA-aaaa/package-lock.json" {
		t.Fatalf("%+v", f)
	}
	if len(deps.Packages) != 1 || len(got["supply"].Findings) != 1 {
		t.Fatal(deps.Packages, got["supply"])
	}
	secrets := got["secrets"]
	if leakErr != nil {
		if secrets.OK || secrets.Error != "gitleaks_missing" {
			t.Fatal("without gitleaks the check says so:", secrets)
		}
		t.Skip("gitleaks is not installed")
	}
	b, _ := json.Marshal(secrets)
	if !secrets.OK || len(secrets.Findings) != 1 || strings.Contains(string(b), secret[4:]) {
		t.Fatalf("one finding and no value: %s", b)
	}
}
