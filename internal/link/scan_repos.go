package link

// Repositories: a bare copy in a temporary folder, read and never built or run.

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

const (
	maxRepos    = 100
	maxLockfile = 8 << 20
	repoTime    = 10 * time.Minute
)

// plain is what another program gets to see of this one's variables: enough to run, and no secret.
func plain(extra ...string) []string {
	var out []string
	for _, k := range []string{"PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "USERPROFILE", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "SSL_CERT_FILE", "GIT_SSL_CAINFO"} {
		if v, ok := os.LookupEnv(k); ok {
			out = append(out, k+"="+v)
		}
	}
	return append(out, extra...)
}

func (s *Scanner) list(ctx context.Context, token string) ([]string, error) {
	if !s.cfg.AllRepos {
		return s.cfg.Repos, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.github.com/user/repos?affiliation=owner&sort=full_name&per_page=100", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/vnd.github+json")
	res, err := s.intel.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	var all []struct {
		Name     string `json:"full_name"`
		Archived bool
		Fork     bool
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("status %d", res.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 8<<20)).Decode(&all); err != nil {
		return nil, err
	}
	var out []string
	for _, r := range all {
		if !r.Archived && !r.Fork && repoRe.MatchString(r.Name) && !office.MatchString(r.Name) {
			out = append(out, r.Name)
		}
	}
	return out, nil
}

// gitleaks finds the program, checks it is the expected one and that it still finds a secret.
func (s *Scanner) gitleaks(ctx context.Context) (string, error) {
	bin, err := exec.LookPath(s.cfg.Gitleaks)
	if err != nil {
		return "", errors.New("gitleaks_missing")
	}
	if s.cfg.SHA256 != "" {
		f, err := os.Open(bin)
		if err != nil {
			return "", errors.New("gitleaks_missing")
		}
		defer f.Close()
		h := sha256.New()
		if _, err := io.Copy(h, f); err != nil || hex.EncodeToString(h.Sum(nil)) != s.cfg.SHA256 {
			return "", errors.New("gitleaks_changed")
		}
	}
	// The planted secret is made up on the spot, so that no file holds one.
	dir, err := os.MkdirTemp("", "orbit-selftest-*")
	if err != nil {
		return "", errors.New("self_test_failed")
	}
	defer os.RemoveAll(dir)
	const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
	b := make([]byte, 36)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = letters[int(b[i])%len(letters)]
	}
	if err := os.WriteFile(filepath.Join(dir, "config.py"), []byte("github_token = \""+"ghp"+"_"+string(b)+"\"\n"), 0o600); err != nil {
		return "", errors.New("self_test_failed")
	}
	found, err := leaks(ctx, bin, "dir", dir)
	if err != nil || len(found) == 0 {
		return "", errors.New("self_test_failed")
	}
	return bin, nil
}

type leak struct {
	RuleID    string
	File      string
	StartLine int
	Commit    string
}

func leaks(ctx context.Context, bin, mode, dir string) ([]leak, error) {
	out, err := os.CreateTemp("", "orbit-leaks-*.json")
	if err != nil {
		return nil, err
	}
	out.Close()
	defer os.Remove(out.Name())
	cmd := exec.CommandContext(ctx, bin, mode, "--redact=100", "--no-banner", "--exit-code", "0", "--report-format", "json", "--report-path", out.Name(), dir)
	cmd.Env = plain()
	cmd.WaitDelay = time.Second
	hide(cmd)
	if err := cmd.Run(); err != nil {
		return nil, err
	}
	b, err := os.ReadFile(out.Name())
	if err != nil {
		return nil, err
	}
	var found []leak
	return found, json.Unmarshal(b, &found)
}

func clone(ctx context.Context, url, token, dir string) error {
	auth := base64.StdEncoding.EncodeToString([]byte("x-access-token:" + token))
	// The token goes in a variable: arguments can be read by other users of this computer.
	cmd := exec.CommandContext(ctx, "git", "-c", "core.hooksPath=/dev/null", "clone", "--quiet", "--bare", "--single-branch", url, dir)
	cmd.Env = plain("GIT_TERMINAL_PROMPT=0", "GIT_CONFIG_COUNT=1", "GIT_CONFIG_KEY_0=http.https://github.com/.extraHeader", "GIT_CONFIG_VALUE_0=Authorization: Basic "+auth)
	cmd.WaitDelay = time.Second
	hide(cmd)
	return cmd.Run()
}

func inRepo(ctx context.Context, dir string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, "git", append([]string{"-C", dir}, args...)...)
	cmd.Env = plain()
	cmd.WaitDelay = time.Second
	hide(cmd)
	return cmd.Output()
}

// repos scans each repository and returns the CVEs that are known to be exploited.
func (s *Scanner) repos(ctx context.Context, emit func(Report)) []string {
	all := func(why string) {
		for _, r := range s.cfg.Repos {
			for _, c := range []string{"deps", "secrets"} {
				emit(failed(c, r, why))
			}
		}
		if s.cfg.AllRepos {
			for _, c := range []string{"deps", "secrets"} {
				emit(failed(c, "*", why))
			}
		}
	}
	token := os.Getenv(s.cfg.Token)
	if token == "" {
		all("no_token")
		return nil
	}
	list, err := s.list(ctx, token)
	if err != nil {
		all("github_unreachable")
		return nil
	}
	kev, err := s.intel.exploited(ctx)
	if err != nil {
		kev = nil
	}
	bin, leakErr := s.gitleaks(ctx)
	// The vulnerability database must still know a package that is certainly vulnerable.
	osvErr := ""
	if ids, err := s.intel.affected(ctx, []pkg{{eco: "npm", name: "lodash", version: "4.17.20"}}); err != nil {
		osvErr = "osv_unreachable"
	} else if len(ids[0]) == 0 {
		osvErr = "self_test_failed"
	}
	for n, repo := range list {
		if n >= maxRepos || ctx.Err() != nil {
			break
		}
		s.repo(ctx, repo, token, kev, bin, leakErr, osvErr, emit)
	}
	return kev
}

var usesRe = regexp.MustCompile(`(?m)^\s*(?:-\s*)?uses:\s*['"]?([^\s'"#]+)`)
var pinnedRe = regexp.MustCompile(`@([0-9a-f]{40}|sha256:[0-9a-f]{64})$`)

// unpinned counts actions that another person can change under the same name.
func unpinned(workflow []byte) (n int) {
	for _, m := range usesRe.FindAllSubmatch(workflow, -1) {
		if ref := string(m[1]); !strings.HasPrefix(ref, "./") && !pinnedRe.MatchString(ref) {
			n++
		}
	}
	return n
}

func (s *Scanner) repo(ctx context.Context, repo, token string, kev []string, bin string, leakErr error, osvErr string, emit func(Report)) {
	ctx, cancel := context.WithTimeout(ctx, repoTime)
	defer cancel()
	dir, err := os.MkdirTemp("", "orbit-scan-*")
	if err == nil {
		defer os.RemoveAll(dir)
		err = clone(ctx, "https://github.com/"+repo+".git", token, dir)
	}
	if err != nil {
		for _, c := range []string{"deps", "secrets", "supply"} {
			emit(failed(c, repo, "clone_failed"))
		}
		return
	}
	s.read(ctx, repo, dir, kev, bin, leakErr, osvErr, emit)
}

// read scans a copy that is already there.
func (s *Scanner) read(ctx context.Context, repo, dir string, kev []string, bin string, leakErr error, osvErr string, emit func(Report)) {
	switch {
	case leakErr != nil:
		emit(failed("secrets", repo, leakErr.Error()))
	default:
		found, err := leaks(ctx, bin, "git", dir)
		if err != nil {
			emit(failed("secrets", repo, "gitleaks_failed"))
			break
		}
		r := Report{Check: "secrets", Target: repo, OK: true, Complete: true, Tool: "gitleaks"}
		for _, l := range found {
			r.Findings = append(r.Findings, Finding{
				Key: fmt.Sprintf("%s/%s/%s/%d", l.RuleID, l.File, l.Commit, l.StartLine), Kind: "secret", Severity: "critical",
				Title: l.RuleID, Location: fmt.Sprintf("%s:%d @ %.8s", l.File, l.StartLine, l.Commit),
			})
		}
		emit(r)
	}

	tree, err := inRepo(ctx, dir, "ls-tree", "-r", "-z", "--name-only", "HEAD")
	if err != nil {
		emit(failed("deps", repo, "read_failed"))
		emit(failed("supply", repo, "read_failed"))
		return
	}
	type found struct {
		pkg
		file string
	}
	var packages []found
	complete, open, actions := true, 0, []string{}
	for _, file := range strings.Split(string(tree), "\x00") {
		workflow := strings.HasPrefix(file, ".github/workflows/") && (path.Ext(file) == ".yml" || path.Ext(file) == ".yaml")
		parse := lockfile(file)
		if parse == nil && !workflow {
			continue
		}
		b, err := inRepo(ctx, dir, "cat-file", "blob", "HEAD:"+file)
		if err != nil || len(b) > maxLockfile {
			complete = false
			continue
		}
		if workflow {
			if n := unpinned(b); n > 0 {
				open += n
				actions = append(actions, path.Base(file))
			}
			continue
		}
		list := parse(b)
		// A lockfile with content that gives nothing was not understood.
		if len(list) == 0 && path.Base(file) != "go.mod" && path.Base(file) != "requirements.txt" && len(b) > 200 {
			complete = false
		}
		for _, p := range list {
			packages = append(packages, found{p, file})
		}
	}
	supply := Report{Check: "supply", Target: repo, OK: true, Complete: true, Tool: "orbit-link"}
	if open > 0 {
		slices.Sort(actions)
		supply.Findings = []Finding{{Key: "unpinned_actions", Kind: "supply", Severity: "low", Title: "unpinned_actions", Location: fmt.Sprintf("%d · %s", open, strings.Join(actions, ", "))}}
	}
	emit(supply)

	if osvErr != "" {
		emit(failed("deps", repo, osvErr))
		return
	}
	list := make([]pkg, len(packages))
	for k, p := range packages {
		list[k] = p.pkg
	}
	ids, err := s.intel.affected(ctx, list)
	if err != nil {
		emit(failed("deps", repo, "osv_unreachable"))
		return
	}
	r := Report{Check: "deps", Target: repo, OK: true, Complete: complete, Tool: "osv"}
	exploited := map[string]bool{}
	for _, id := range kev {
		exploited[id] = true
	}
	var cves []string
	for k, p := range packages {
		r.Packages = append(r.Packages, [4]string{p.eco, p.name, p.version, p.scope})
		// One vulnerability is often listed by several databases under several names.
		seen := map[string]bool{}
		slices.Sort(ids[k]) // "GHSA-…" sorts before "RUSTSEC-…" and "PYSEC-…", so GitHub's name wins
		for _, id := range ids[k] {
			a, err := s.intel.advisory(ctx, id)
			if err != nil {
				emit(failed("deps", repo, "osv_unreachable"))
				return
			}
			names := append([]string{a.ID}, a.Aliases...)
			if a.Withdrawn != "" || slices.ContainsFunc(names, func(n string) bool { return seen[n] }) {
				continue
			}
			for _, n := range names {
				seen[n] = true
			}
			name, cve := a.ID, ""
			for _, n := range names {
				if strings.HasPrefix(n, "GHSA-") {
					name = n
				}
				if strings.HasPrefix(n, "CVE-") {
					cve = n
				}
			}
			fix, informational := a.fixed(p.pkg)
			f := Finding{
				Key: p.eco + "/" + p.name + "/" + name + "/" + p.file, Kind: "vuln", Severity: a.severity(), Title: a.Summary, Location: p.file,
				Fix: fix, Advisory: name, CVE: cve, Package: p.name, Scope: p.scope, KEV: exploited[cve],
			}
			if strings.HasPrefix(a.ID, "MAL-") {
				f.Kind = "malware"
			}
			if informational != "" {
				f.Severity = "info"
			}
			if f.Title == "" {
				f.Title = name
			}
			if cve != "" {
				cves = append(cves, cve)
			}
			r.Findings = append(r.Findings, f)
		}
	}
	slices.Sort(cves)
	// Without a score the finding still counts; it only sorts lower.
	scores, _ := s.intel.likely(ctx, slices.Compact(cves))
	for k := range r.Findings {
		if v, ok := scores[r.Findings[k].CVE]; ok {
			r.Findings[k].EPSS = &v
		}
	}
	emit(r)
}
