package link

// Scan: the checks of the Security Center that need this computer. It reads repositories
// and itself, changes nothing, and sends what it found. Secret values never leave: they are
// blanked by gitleaks before anything else sees them.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sync"
	"time"
)

// ScanConfig is the part of link.json that switches scanning on.
type ScanConfig struct {
	// Hours between two scans, 24 by default.
	Hours int `json:"every_hours,omitempty"`
	// Token names the variable that holds a GitHub token with read access to Contents and Metadata.
	Token string `json:"token,omitempty"`
	// Repos are "owner/name". AllRepos takes every repository the token's owner has instead.
	Repos    []string `json:"repos,omitempty"`
	AllRepos bool     `json:"all_repos,omitempty"`
	// Gitleaks is the program that looks for secrets, "gitleaks" by default. With a SHA-256
	// set, a program that does not match it is not run.
	Gitleaks string `json:"gitleaks,omitempty"`
	SHA256   string `json:"gitleaks_sha256,omitempty"`
	// Host looks at this computer: pending updates, listening ports and, on Linux, SSH logins.
	Host bool `json:"host,omitempty"`
	// Outside are other servers of the owner whose ports this computer tries from where it is.
	Outside []Outside `json:"outside,omitempty"`
}

// Outside is one server that is looked at from outside. Its address stays on this computer.
type Outside struct {
	Name    string `json:"name"`
	Address string `json:"address"`
	Ports   []int  `json:"ports,omitempty"`
	// Expect is a port that is open for sure, 443 by default. If it does not answer, the look
	// failed, and "nothing else is open" would mean nothing.
	Expect int `json:"expect,omitempty"`
}

var (
	repoRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$`)
	shaRe  = regexp.MustCompile(`^[0-9a-f]{64}$`)
	hostRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9.:-]{0,252}$`)
)

func (s *ScanConfig) check() error {
	if s.Hours == 0 {
		s.Hours = 24
	}
	if s.Hours < 1 || s.Hours > 168 {
		return errors.New("every_hours is 1 to 168")
	}
	if s.Gitleaks == "" {
		s.Gitleaks = "gitleaks"
	}
	if s.SHA256 != "" && !shaRe.MatchString(s.SHA256) {
		return errors.New("gitleaks_sha256 is 64 lower case hex digits")
	}
	repos := s.AllRepos || len(s.Repos) > 0
	if repos && !envRe.MatchString(s.Token) {
		return errors.New("token is the name of a variable, needed to read repositories")
	}
	if len(s.Repos) > 100 || len(s.Outside) > 10 {
		return errors.New("at most 100 repos and 10 outside servers")
	}
	for _, r := range s.Repos {
		if !repoRe.MatchString(r) || office.MatchString(r) {
			return fmt.Errorf("repository %q can not be scanned", r)
		}
	}
	for _, o := range s.Outside {
		if !nameRe.MatchString(o.Name) || !hostRe.MatchString(o.Address) || office.MatchString(o.Address) {
			return fmt.Errorf("outside server %q: give a name and an address of your own", o.Name)
		}
		if len(o.Ports) > 100 {
			return fmt.Errorf("outside server %q: at most 100 ports", o.Name)
		}
		for _, p := range append([]int{o.Expect}, o.Ports...) {
			if p < 0 || p > 65535 {
				return fmt.Errorf("outside server %q: bad port", o.Name)
			}
		}
	}
	if !repos && !s.Host && len(s.Outside) == 0 {
		return errors.New("name repos, host or outside")
	}
	return nil
}

// Report is what one check found on one target.
type Report struct {
	Type   string `json:"type"`
	Check  string `json:"check"`
	Target string `json:"target"`
	OK     bool   `json:"ok"`
	// Complete says that everything was looked at, so what is not listed is gone.
	Complete bool        `json:"complete"`
	Error    string      `json:"error,omitempty"`
	Tool     string      `json:"tool,omitempty"`
	Every    int         `json:"every"`
	Findings []Finding   `json:"findings"`
	Packages [][4]string `json:"packages,omitempty"`
}

// Finding is one problem. Key stays the same as long as it is the same problem.
type Finding struct {
	Key      string   `json:"key"`
	Kind     string   `json:"kind"`
	Severity string   `json:"severity"`
	Title    string   `json:"title"`
	Location string   `json:"location,omitempty"`
	Fix      string   `json:"fix,omitempty"`
	Advisory string   `json:"advisory,omitempty"`
	CVE      string   `json:"cve,omitempty"`
	Package  string   `json:"package,omitempty"`
	Port     int      `json:"port,omitempty"`
	EPSS     *float64 `json:"epss,omitempty"`
	KEV      bool     `json:"kev,omitempty"`
	Scope    string   `json:"scope,omitempty"`
}

const maxReportFindings = 1000

// Scanner runs the checks, on its schedule and when Orbit asks.
type Scanner struct {
	cfg   ScanConfig
	state string
	drop  []string
	intel *intel
	mu    sync.Mutex
	now   chan struct{}
}

// NewScanner keeps what it has to remember in the file state.
func NewScanner(cfg ScanConfig, state string, drop []string) *Scanner {
	return &Scanner{cfg: cfg, state: state, drop: drop, intel: newIntel(), now: make(chan struct{}, 1)}
}

// Offer says which checks this computer runs.
func (s *Scanner) Offer() []string {
	var out []string
	if s.cfg.AllRepos || len(s.cfg.Repos) > 0 {
		out = append(out, "deps", "secrets", "supply")
	}
	if s.cfg.Host {
		out = append(out, "updates", "ports")
		if runtime.GOOS == "linux" {
			out = append(out, "auth")
		}
	}
	if len(s.cfg.Outside) > 0 {
		out = append(out, "exposed")
	}
	return out
}

// Ask starts a scan now, unless one is waiting already.
func (s *Scanner) Ask() {
	select {
	case s.now <- struct{}{}:
	default:
	}
}

type scanMemory struct {
	Last int64 `json:"last"`
	// Logins are hashes of who signed in from where, so that a new place is noticed.
	Logins []string `json:"logins,omitempty"`
}

func (s *Scanner) remember() (m scanMemory) {
	b, err := os.ReadFile(s.state)
	if err == nil {
		_ = json.Unmarshal(b, &m)
	}
	return m
}

func (s *Scanner) keep(m scanMemory) {
	b, err := json.Marshal(m)
	if err == nil {
		err = os.MkdirAll(filepath.Dir(s.state), 0o700)
	}
	if err == nil {
		err = os.WriteFile(s.state, b, 0o600)
	}
	if err != nil {
		slog.Warn("can not remember the scan", "error", err)
	}
}

// Run scans when it is due or asked for, until ctx is done.
func (s *Scanner) Run(ctx context.Context, send func(any) error) {
	every := time.Duration(s.cfg.Hours) * time.Hour
	for {
		wait := max(time.Until(time.Unix(s.remember().Last, 0).Add(every)), 0)
		select {
		case <-ctx.Done():
			return
		case <-s.now:
		case <-time.After(wait):
		}
		if err := s.Scan(ctx, send); err != nil {
			if ctx.Err() == nil {
				slog.Warn("scan not sent", "error", err)
			}
			return
		}
	}
}

// Scan runs every check once. A check that fails says so, and the others go on.
func (s *Scanner) Scan(ctx context.Context, send func(any) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	mem := s.remember()
	var sent error
	emit := func(r Report) {
		r.Type, r.Every = "scan", s.cfg.Hours*3600
		if r.Findings == nil {
			r.Findings = []Finding{}
		}
		if len(r.Findings) > maxReportFindings {
			r.Findings, r.Complete = r.Findings[:maxReportFindings], false
		}
		if sent == nil {
			sent = send(r)
		}
	}
	if s.cfg.AllRepos || len(s.cfg.Repos) > 0 {
		kev := s.repos(ctx, emit)
		if len(kev) > 0 && sent == nil {
			sent = send(map[string]any{"type": "scan", "check": "kev", "ids": kev})
		}
	}
	if s.cfg.Host {
		s.host(ctx, &mem, emit)
	}
	for _, o := range s.cfg.Outside {
		emit(lookFromOutside(ctx, o))
	}
	if sent != nil {
		return sent
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	mem.Last = time.Now().Unix()
	s.keep(mem)
	return nil
}

func failed(check, target, why string) Report {
	return Report{Check: check, Target: target, Error: why}
}
