package link

// Reads lockfiles. What is only needed to build or test counts as development, where the
// file says so.

import (
	"encoding/json"
	"path"
	"strings"
)

type pkg struct{ eco, name, version, scope string }

// lockfiles are the files that name exact versions.
var lockfiles = map[string]func([]byte) []pkg{
	"pnpm-lock.yaml":    pnpmLock,
	"package-lock.json": npmLock,
	"Cargo.lock":        cargoLock,
	"go.mod":            goMod,
	"requirements.txt":  requirements,
}

func lockfile(file string) func([]byte) []pkg {
	if strings.Contains("/"+file, "/node_modules/") || strings.Contains("/"+file, "/vendor/") {
		return nil
	}
	return lockfiles[path.Base(file)]
}

// yamlLine splits a line of the simple YAML that pnpm writes into depth, key and value.
func yamlLine(line string) (depth int, key, value string, ok bool) {
	text := strings.TrimLeft(line, " ")
	if text == "" || text[0] == '#' || text[0] == '-' {
		return 0, "", "", false
	}
	depth = (len(line) - len(text)) / 2
	if text[0] == '\'' || text[0] == '"' {
		end := strings.IndexByte(text[1:], text[0])
		if end < 0 {
			return 0, "", "", false
		}
		key, text = text[1:end+1], text[end+2:]
	} else {
		i := strings.Index(text, ": ")
		if i < 0 {
			i = strings.LastIndexByte(text, ':')
		}
		if i < 0 {
			return 0, "", "", false
		}
		key, text = text[:i], text[i:]
	}
	value = strings.Trim(strings.TrimPrefix(text, ":"), ` '"`)
	return depth, key, value, true
}

// nameVersion splits "@scope/name@1.2.3(peer@4)" into name and version.
func nameVersion(s string) (string, string) {
	s, _, _ = strings.Cut(s, "(")
	i := strings.LastIndexByte(s, '@')
	if i <= 0 {
		return "", ""
	}
	return s[:i], s[i+1:]
}

// pnpmLock reads version 9. Runtime is everything reachable from "dependencies" of a project.
func pnpmLock(b []byte) []pkg {
	var section, group, name, snapshot string
	var roots, packages []string
	graph := map[string][]string{}
	ref := func(dep, version string) string {
		// An alias points at "real-name@1.0.0" instead of a version.
		if v, _, _ := strings.Cut(version, "("); strings.Contains(v, "@") {
			return version
		}
		return dep + "@" + version
	}
	for line := range strings.Lines(string(b)) {
		depth, key, value, ok := yamlLine(strings.TrimRight(line, "\r\n"))
		if !ok {
			continue
		}
		switch {
		case depth == 0:
			section = key
		case section == "importers" && depth == 2:
			group = key
		case section == "importers" && depth == 3:
			name = key
		case section == "importers" && depth == 4 && key == "version" && group != "devDependencies":
			roots = append(roots, ref(name, value))
		case section == "packages" && depth == 1:
			packages = append(packages, key)
		case section == "snapshots" && depth == 1:
			snapshot = key
		case section == "snapshots" && depth == 2:
			group = key
		case section == "snapshots" && depth == 3 && (group == "dependencies" || group == "optionalDependencies"):
			graph[snapshot] = append(graph[snapshot], ref(key, value))
		}
	}
	// Snapshots carry their peers in the key, so the graph is walked by name and version.
	plain := func(s string) string { s, _, _ = strings.Cut(s, "("); return s }
	edges := map[string][]string{}
	for from, to := range graph {
		for _, t := range to {
			edges[plain(from)] = append(edges[plain(from)], plain(t))
		}
	}
	runtime := map[string]bool{}
	for todo := roots; len(todo) > 0; {
		next := plain(todo[len(todo)-1])
		todo = todo[:len(todo)-1]
		if !runtime[next] {
			runtime[next] = true
			todo = append(todo, edges[next]...)
		}
	}
	var out []pkg
	for _, p := range packages {
		if n, v := nameVersion(p); n != "" {
			scope := "development"
			if runtime[plain(p)] {
				scope = "runtime"
			}
			out = append(out, pkg{"npm", n, v, scope})
		}
	}
	return out
}

func npmLock(b []byte) []pkg {
	var f struct {
		Packages map[string]struct {
			Name, Version string
			Dev, Link     bool
		}
	}
	if json.Unmarshal(b, &f) != nil {
		return nil
	}
	var out []pkg
	for at, p := range f.Packages {
		i := strings.LastIndex(at, "node_modules/")
		if i < 0 || p.Link || p.Version == "" {
			continue
		}
		name, scope := at[i+len("node_modules/"):], "runtime"
		if p.Name != "" {
			name = p.Name
		}
		if p.Dev {
			scope = "development"
		}
		out = append(out, pkg{"npm", name, p.Version, scope})
	}
	return out
}

func cargoLock(b []byte) []pkg {
	var out []pkg
	var p pkg
	source := false
	end := func() {
		// A crate without a source is part of the repository itself.
		if p.name != "" && source {
			out = append(out, p)
		}
		p, source = pkg{eco: "rust"}, false
	}
	for line := range strings.Lines(string(b)) {
		line = strings.TrimSpace(line)
		key, value, _ := strings.Cut(line, " = ")
		value = strings.Trim(value, `"`)
		switch {
		case line == "[[package]]":
			end()
		case key == "name":
			p.eco, p.name = "rust", value
		case key == "version":
			p.version = value
		case key == "source":
			source = true
		}
	}
	end()
	return out
}

func goMod(b []byte) []pkg {
	var out []pkg
	block := false
	for line := range strings.Lines(string(b)) {
		f := strings.Fields(line)
		if len(f) == 0 {
			continue
		}
		switch {
		case f[0] == "require" && len(f) > 1 && f[1] == "(":
			block = true
			continue
		case f[0] == ")":
			block = false
			continue
		case f[0] == "require":
			f = f[1:]
		case !block:
			continue
		}
		if len(f) >= 2 && strings.HasPrefix(f[1], "v") {
			out = append(out, pkg{"go", f[0], strings.TrimPrefix(f[1], "v"), ""})
		}
	}
	return out
}

func requirements(b []byte) []pkg {
	var out []pkg
	for line := range strings.Lines(string(b)) {
		line, _, _ = strings.Cut(line, "#")
		line, _, _ = strings.Cut(line, ";")
		name, version, ok := strings.Cut(strings.TrimSpace(line), "==")
		if ok {
			name, _, _ = strings.Cut(name, "[")
			out = append(out, pkg{"pip", strings.TrimSpace(name), strings.TrimSpace(strings.Fields(version + " x")[0]), ""})
		}
	}
	return out
}
