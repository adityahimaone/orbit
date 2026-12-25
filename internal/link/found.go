package link

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
)

// Found is a server that another agent on this computer uses. It never carries the value of
// a secret, except in values, which only Import reads.
type Found struct {
	Name, From string
	// Remote is an address that Orbit can reach by itself. Such a server is added in Orbit.
	Remote string
	// Keys names the headers or parameters that hold a key for Remote.
	Keys []string
	// Server is the entry for link.json when it has to run here.
	Server *Server
	// Problem says why the entry can not be shared as it is.
	Problem string
	values  map[string]string
}

// AgentFiles are the settings of the agents that are known to keep MCP servers in a file.
func AgentFiles() []string {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil
	}
	files := []string{".claude.json", ".gemini/config/mcp_config.json", ".gemini/antigravity/mcp_config.json", ".gemini/settings.json", ".cursor/mcp.json", ".codex/config.toml"}
	for i, f := range files {
		files[i] = filepath.Join(home, filepath.FromSlash(f))
	}
	if dir, err := os.UserConfigDir(); err == nil {
		files = append(files, filepath.Join(dir, "Claude", "claude_desktop_config.json"), filepath.Join(dir, "Code", "User", "mcp.json"))
	}
	return files
}

type agentEntry struct {
	Command                 json.RawMessage
	Args                    []string
	Env, Environment        map[string]string
	URL, HTTPURL, ServerURL string
	Headers                 map[string]string
	HTTPHeaders             map[string]string `json:"http_headers"`
	Disabled                bool
}

// Look reads the servers from the settings of one agent.
func Look(file string) ([]Found, error) {
	b, err := os.ReadFile(file)
	if err != nil {
		return nil, err
	}
	all := map[string]agentEntry{}
	if strings.HasSuffix(file, ".toml") {
		err = codex(string(b), all)
	} else {
		type list = map[string]json.RawMessage
		var c struct {
			McpServers, Servers list
			Projects            map[string]struct{ McpServers list }
		}
		if err = json.Unmarshal(b, &c); err == nil {
			lists := []list{c.McpServers, c.Servers}
			for _, p := range slices.Sorted(maps.Keys(c.Projects)) {
				lists = append(lists, c.Projects[p].McpServers)
			}
			for _, l := range lists {
				for name, r := range l {
					var e agentEntry
					if _, known := all[name]; !known && json.Unmarshal(r, &e) == nil {
						all[name] = e
					}
				}
			}
		}
	}
	if err != nil {
		// The parser may quote the file, and the file may hold a key.
		return nil, errors.New("it is not in a form this program can read")
	}
	var out []Found
	for _, name := range slices.Sorted(maps.Keys(all)) {
		if f := describe(name, all[name]); f != nil {
			f.From = file
			out = append(out, *f)
		}
	}
	return out, nil
}

var (
	unsafeName = regexp.MustCompile(`[^a-z0-9]+`)
	remoteTool = regexp.MustCompile(`^mcp-remote(@.*)?$`)
)

func describe(name string, e agentEntry) *Found {
	f := &Found{Name: strings.Trim(unsafeName.ReplaceAllString(strings.ToLower(name), "-"), "-"), values: map[string]string{}}
	if len(f.Name) > 40 {
		f.Name = strings.Trim(f.Name[:40], "-")
	}
	for _, u := range []string{e.URL, e.HTTPURL, e.ServerURL} {
		if u != "" {
			return f.address(u, slices.Concat(slices.Sorted(maps.Keys(e.Headers)), slices.Sorted(maps.Keys(e.HTTPHeaders))))
		}
	}
	var argv []string
	var one string
	if json.Unmarshal(e.Command, &one) == nil {
		argv = append([]string{one}, e.Args...)
	} else if json.Unmarshal(e.Command, &argv) != nil || len(argv) == 0 {
		return nil
	}
	// mcp-remote only carries an address to agents that can not use one. Orbit can.
	if i := slices.IndexFunc(argv, remoteTool.MatchString); i >= 0 {
		if j := slices.IndexFunc(argv[i:], func(a string) bool { return strings.HasPrefix(a, "https://") }); j >= 0 {
			var keys []string
			for k, a := range argv {
				if a == "--header" && k+1 < len(argv) {
					keys = append(keys, strings.SplitN(argv[k+1], ":", 2)[0])
				}
			}
			return f.address(argv[i+j], keys)
		}
	}
	maps.Copy(f.values, e.Env)
	maps.Copy(f.values, e.Environment)
	f.Server = &Server{Name: f.Name, Command: argv, Secrets: slices.Sorted(maps.Keys(f.values)), Tools: []string{"*"}}
	if err := f.Server.check(); err != nil {
		f.Problem = err.Error()
	}
	return f
}

func (f *Found) address(raw string, keys []string) *Found {
	u, err := url.Parse(raw)
	if err != nil {
		f.Problem = "its address is not valid"
		return f
	}
	keys = append(keys, slices.Sorted(maps.Keys(u.Query()))...)
	u.RawQuery, u.Fragment, u.User = "", "", nil
	f.Keys = keys
	if u.Scheme == "https" && !private(u.Hostname()) {
		f.Remote = u.String()
		if forbidden.MatchString(f.Name + " " + f.Remote) {
			f.Problem = "this kind of server is never shared"
		}
		return f
	}
	f.Server = &Server{Name: f.Name, URL: u.String(), Tools: []string{"*"}}
	if len(keys) > 0 {
		f.Problem = "it needs a key: add it to link.json by hand, with bearer"
	} else if err := f.Server.check(); err != nil {
		f.Problem = err.Error()
	}
	return f
}

// codex reads the few parts of TOML that Codex writes for its servers.
func codex(text string, all map[string]agentEntry) error {
	var name string
	var env bool
	set := func(e *agentEntry, key, value string) error {
		if strings.HasPrefix(value, "'") {
			value = string(raw(strings.Trim(value, "'")))
		}
		switch {
		case env:
			var v string
			err := json.Unmarshal([]byte(value), &v)
			if e.Env == nil {
				e.Env = map[string]string{}
			}
			e.Env[key] = v
			return err
		case key == "command":
			e.Command = json.RawMessage(value)
			return nil
		case key == "args":
			return json.Unmarshal([]byte(value), &e.Args)
		case key == "url":
			return json.Unmarshal([]byte(value), &e.URL)
		case key == "env" || key == "http_headers":
			m := map[string]string{}
			for _, p := range regexp.MustCompile(`"?([\w-]+)"?\s*=\s*("(?:[^"\\]|\\.)*")`).FindAllStringSubmatch(value, -1) {
				var v string
				if err := json.Unmarshal([]byte(p[2]), &v); err != nil {
					return err
				}
				m[p[1]] = v
			}
			if key == "env" {
				e.Env = m
			} else {
				e.HTTPHeaders = m
			}
		}
		return nil
	}
	for line := range strings.Lines(text) {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "[") {
			section := strings.Split(strings.Trim(line, "[] "), ".")
			name, env = "", false
			if section[0] == "mcp_servers" && len(section) > 1 {
				name = strings.Trim(section[1], `"`)
				env = len(section) == 3 && section[2] == "env"
				if len(section) > 2 && !env {
					name = ""
				}
			}
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if name == "" || !ok || strings.HasPrefix(line, "#") {
			continue
		}
		e := all[name]
		if err := set(&e, strings.Trim(strings.TrimSpace(key), `"`), strings.TrimSpace(value)); err != nil {
			return err
		}
		all[name] = e
	}
	return nil
}

// Import adds the servers that can run here to the file, with the values of their secrets in
// the store. What is already in the file stays as it is. It returns what it did, by name.
func Import(p Places, store Secrets, found []Found) (map[string]string, error) {
	file, err := Read(p.Config)
	have := file.Servers
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	did := map[string]string{}
	for _, f := range found {
		if f.Server == nil || f.Problem != "" {
			continue
		}
		if slices.ContainsFunc(have, func(s Server) bool { return s.Name == f.Name }) {
			did[f.Name] = "already in link.json"
			continue
		}
		if len(have) >= maxServers {
			did[f.Name] = fmt.Sprintf("not added, link.json can hold %d servers", maxServers)
			continue
		}
		clash := ""
		for _, k := range f.Server.Secrets {
			old, ok, err := store.Get(k)
			if err != nil {
				return did, err
			}
			if ok && f.values[k] != "" && old != f.values[k] {
				clash = k
			}
		}
		if clash != "" {
			did[f.Name] = "not added, another server uses another value for " + clash
			continue
		}
		for _, k := range f.Server.Secrets {
			// A reference such as ${KEY} is not the value.
			if f.values[k] == "" || strings.HasPrefix(f.values[k], "$") {
				continue
			}
			if err := store.Set(k, f.values[k]); err != nil {
				return did, err
			}
		}
		have = append(have, *f.Server)
		did[f.Name] = "added"
	}
	return did, writeFile(p.Config, File{Servers: have, Runs: file.Runs})
}

// writeFile replaces the file in one step, readable by its owner only.
func writeFile(file string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(file+".new", append(b, '\n'), 0o600); err != nil {
		return err
	}
	return os.Rename(file+".new", file)
}

const windows = runtime.GOOS == "windows"
