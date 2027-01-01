// Package link shares MCP servers of this computer with Orbit over one outgoing connection.
// Orbit can only name a server from the local file. It can not send a command. It can change the
// file only after its owner allowed that on this computer, and each change carries a signature
// of the owner's passkey that is checked here, see edit.go.
package link

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// Server is one entry of link.json. Exactly one of Command, URL and Socket is set.
type Server struct {
	Name string `json:"name"`
	// Command starts a stdio server. Env holds plain settings, Secrets the names of variables
	// that are passed on from this program's own environment.
	Command []string          `json:"command,omitempty"`
	Env     map[string]string `json:"env,omitempty"`
	Secrets []string          `json:"secrets,omitempty"`
	// URL is a Streamable HTTP address on this computer or in the private network.
	URL string `json:"url,omitempty"`
	// Socket is a Unix socket that answers MCP over HTTP at Path (default /mcp).
	Socket string `json:"socket,omitempty"`
	Path   string `json:"path,omitempty"`
	// Bearer names the variable that holds the token for URL or Socket.
	Bearer string `json:"bearer,omitempty"`
	// Tools lists what Orbit may see and run, for example "search_*". Everything else stays here.
	Tools []string `json:"tools"`
}

const maxServers = 30

var (
	nameRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)
	envRe  = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
	// Vaults, office systems and remote shells are never shared, whatever the file says.
	forbidden = regexp.MustCompile(`(?i)bitwarden|vaultwarden|glazeclip|node-agent|fast-8\.com`)
	exact     = regexp.MustCompile(`^(@[^@/]+/)?[^@]+@\d+\.\d+\.\d+[\w.+-]*$`)
	exactPy   = regexp.MustCompile(`^[^@=]+(@|==)\d+(\.\d+)+[\w.+-]*$`)
)

// File is link.json.
type File struct {
	Servers []Server `json:"servers"`
	// Runs lets Orbit start coding harnesses in the folders listed here. Without it, it can not.
	Runs *Runs `json:"runs,omitempty"`
	// Power lets Orbit run these commands to turn a computer on or off.
	Power []PowerTarget `json:"power,omitempty"`
	// Terminals lets the owner open a shell on these hosts from Orbit. Off unless listed.
	Terminals []Terminal `json:"terminals,omitempty"`
	// Metrics set to false stops this computer from telling Orbit how busy and full it is.
	Metrics *bool `json:"metrics,omitempty"`
	// Probes are Linux servers without orbit-link that this computer looks at over ssh.
	Probes []Probe `json:"probes,omitempty"`
	// Scan checks repositories and this computer for the Security Center.
	Scan *ScanConfig `json:"scan,omitempty"`
	// Clipboard lets the owner search GlazeClip here from Orbit. Off unless named.
	Clipboard *ClipboardConfig `json:"clipboard,omitempty"`
}

// Load reads and checks the servers of the file.
func Load(file string) ([]Server, error) {
	c, err := Read(file)
	return c.Servers, err
}

// Read reads and checks the file. One bad entry stops everything, so that a typo is noticed.
func Read(file string) (File, error) {
	var c File
	f, err := os.Open(file)
	if err != nil {
		return c, err
	}
	defer f.Close()
	// Windows has no such bits. There the folder of the user keeps others out.
	if st, err := f.Stat(); !windows && err == nil && st.Mode().Perm()&0o022 != 0 {
		return c, fmt.Errorf("%s can be changed by other users: chmod go-w it", file)
	}
	b, err := io.ReadAll(io.LimitReader(f, maxConfig+1))
	if err != nil {
		return c, err
	}
	if c, err = Parse(b); err != nil {
		return File{}, fmt.Errorf("%s: %w", file, err)
	}
	return c, nil
}

// maxConfig is far more than a full file needs, and fits in one message.
const maxConfig = 128 << 10

// Parse checks the text of a link.json.
func Parse(b []byte) (File, error) {
	var c File
	if len(b) > maxConfig {
		return c, errors.New("the file is too large")
	}
	// Editors on Windows put this mark in front.
	b = bytes.TrimPrefix(b, []byte("\ufeff"))
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	if err := d.Decode(&c); err != nil {
		return File{}, err
	}
	if _, err := d.Token(); err != io.EOF {
		return File{}, errors.New("there is text after the last }")
	}
	if len(c.Servers) > maxServers {
		return File{}, fmt.Errorf("at most %d servers", maxServers)
	}
	seen := map[string]bool{}
	for _, s := range c.Servers {
		if err := s.check(); err != nil {
			return File{}, fmt.Errorf("server %q: %w", s.Name, err)
		}
		if seen[s.Name] {
			return File{}, fmt.Errorf("server %q is listed twice", s.Name)
		}
		seen[s.Name] = true
	}
	if err := checkPower(c.Power); err != nil {
		return File{}, fmt.Errorf("power: %w", err)
	}
	if err := checkProbes(c.Probes); err != nil {
		return File{}, fmt.Errorf("probes: %w", err)
	}
	if err := checkTerminals(c.Terminals); err != nil {
		return File{}, fmt.Errorf("terminals: %w", err)
	}
	if c.Scan != nil {
		if err := c.Scan.check(); err != nil {
			return File{}, fmt.Errorf("scan: %w", err)
		}
	}
	if c.Clipboard != nil {
		if err := c.Clipboard.check(); err != nil {
			return File{}, fmt.Errorf("clipboard: %w", err)
		}
	}
	if c.Runs != nil {
		if err := c.Runs.check(); err != nil {
			return File{}, fmt.Errorf("runs: %w", err)
		}
	}
	return c, nil
}

func (s Server) check() error {
	if !nameRe.MatchString(s.Name) {
		return errors.New("name must be lower case letters, digits and dashes")
	}
	if n := btoi(len(s.Command) > 0) + btoi(s.URL != "") + btoi(s.Socket != ""); n != 1 {
		return errors.New("set exactly one of command, url and socket")
	}
	if forbidden.MatchString(strings.Join(append([]string{s.Name, s.URL, s.Socket}, s.Command...), " ")) {
		return errors.New("this kind of server is never shared")
	}
	if len(s.Tools) == 0 {
		return errors.New(`list the tools to share, for example ["search_*"], or ["*"] for all`)
	}
	for _, p := range s.Tools {
		if _, err := path.Match(p, ""); err != nil || p == "" {
			return fmt.Errorf("bad tool pattern %q", p)
		}
	}
	if len(s.Command) > 0 {
		if s.Bearer != "" || s.Path != "" {
			return errors.New("bearer and path are only for url and socket")
		}
		for k := range s.Env {
			if !envRe.MatchString(k) {
				return fmt.Errorf("bad variable name %q", k)
			}
		}
		for _, k := range s.Secrets {
			if !envRe.MatchString(k) || strings.HasPrefix(k, "ORBIT_") || strings.HasPrefix(k, "CF_ACCESS_") {
				return fmt.Errorf("variable %q can not be passed on", k)
			}
		}
		return pinned(s.Command)
	}
	if len(s.Env) > 0 || len(s.Secrets) > 0 {
		return errors.New("env and secrets are only for command")
	}
	if s.Bearer != "" && !envRe.MatchString(s.Bearer) {
		return errors.New("bearer is the name of a variable, not the token")
	}
	if s.Socket != "" {
		if !(filepath.IsAbs(s.Socket) || strings.HasPrefix(s.Socket, "/")) || (s.Path != "" && !strings.HasPrefix(s.Path, "/")) {
			return errors.New("socket and path must start with /")
		}
		return nil
	}
	if s.Path != "" {
		return errors.New("path is only for socket")
	}
	u, err := url.Parse(s.URL)
	if err != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "https" && !(u.Scheme == "http" && private(u.Hostname()))) {
		return errors.New("url must be https, or http inside this computer or the private network")
	}
	return nil
}

// private says whether plain HTTP stays on this computer or in a network of the owner.
func private(host string) bool {
	if host == "localhost" || strings.HasSuffix(host, ".ts.net") {
		return true
	}
	ip := net.ParseIP(host)
	_, tailnet, _ := net.ParseCIDR("100.64.0.0/10")
	return ip != nil && (ip.IsLoopback() || ip.IsPrivate() || tailnet.Contains(ip))
}

// pinned refuses package runners without an exact version: they would run new code unseen.
func pinned(command []string) error {
	name := strings.TrimSuffix(filepath.Base(command[0]), ".cmd")
	want, args := exact, command[1:]
	switch name {
	case "npx", "bunx", "pnpx":
	case "uvx", "pipx":
		want = exactPy
	case "npm", "pnpm", "yarn", "bun", "uv":
		if !slices.ContainsFunc(args, func(a string) bool { return slices.Contains([]string{"exec", "dlx", "x", "tool"}, a) }) {
			return nil
		}
		if name == "uv" {
			want = exactPy
		}
	default:
		return nil
	}
	if !slices.ContainsFunc(args, want.MatchString) {
		return fmt.Errorf("%s needs an exact version, for example package@1.2.3", name)
	}
	return nil
}

// Kind is what Orbit shows next to the name.
func (s Server) Kind() string {
	switch {
	case s.Socket != "":
		return "socket"
	case s.URL != "":
		return "http"
	}
	return "command"
}

// Hash changes when this server is reached or run in another way. Orbit then asks its owner
// again. It covers names of secrets, never values, and not the tool patterns: a tool that
// becomes visible is new to Orbit anyway.
func (s Server) Hash() string {
	s.Tools = nil
	b, _ := json.Marshal(s) // map keys are sorted
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:8])
}

// Shares says whether Orbit may see and run a tool.
func (s Server) Shares(tool string) bool {
	return slices.ContainsFunc(s.Tools, func(p string) bool { ok, _ := path.Match(p, tool); return ok || p == "*" })
}

func btoi(b bool) int {
	if b {
		return 1
	}
	return 0
}
