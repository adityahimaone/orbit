package link

// Finding Git folders under one folder that the owner names, so that nobody has to type each
// path into link.json. Nothing is offered by this: the owner ticks folders and signs the file.

import (
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

const (
	findDepth = 3    // ~/Development/group/repo
	findMax   = 200  // folders reported
	findSeen  = 5000 // folders looked into, so that a huge tree ends
)

var errFindRoot = &Error{Code: "config_root", Message: "name a folder inside the home folder"}

// Found folders: those that can be offered, how many were left out as office code, and whether
// the search stopped before it saw everything.
type folders struct {
	Paths  []string `json:"paths"`
	Hidden int      `json:"hidden"`
	More   bool     `json:"more"`
}

// findRepos looks for Git checkouts under root, which is inside the home folder. Links are not
// followed, and neither are hidden folders, packages of others or what is inside a checkout.
func findRepos(root string) (folders, error) {
	out := folders{Paths: []string{}}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return out, errFindRoot
	}
	root = strings.TrimSpace(root)
	if rest, ok := strings.CutPrefix(root, "~"); ok {
		root = filepath.Join(home, rest)
	}
	root = filepath.Clean(root)
	// Compared as the disk has them, so that a link can not lead out of the home folder.
	realHome, err1 := filepath.EvalSymlinks(home)
	realRoot, err2 := filepath.EvalSymlinks(root)
	if !filepath.IsAbs(root) || err1 != nil || err2 != nil {
		return out, errFindRoot
	}
	if rel, err := filepath.Rel(realHome, realRoot); err != nil || !filepath.IsLocal(rel) {
		return out, errFindRoot
	}
	seen := 0
	var walk func(dir string, depth int)
	walk = func(dir string, depth int) {
		if seen++; seen > findSeen || len(out.Paths) >= findMax {
			out.More = true
			return
		}
		// A worktree has a file called .git. Only checkouts with their own data count.
		if st, err := os.Stat(filepath.Join(dir, ".git")); err == nil && st.IsDir() && dir != home {
			if (Workspace{ID: "found", Path: dir, Harness: harnesses[:1], Permission: "default"}).check() != nil {
				out.Hidden++
				return
			}
			out.Paths = append(out.Paths, dir)
			return
		}
		if depth == findDepth {
			return
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, e := range entries {
			name := e.Name()
			if e.Type()&fs.ModeSymlink != 0 || !e.IsDir() || strings.HasPrefix(name, ".") || name == "node_modules" || name == "vendor" || name == "Library" || name == "AppData" {
				continue
			}
			walk(filepath.Join(dir, name), depth+1)
		}
	}
	walk(root, 0)
	slices.Sort(out.Paths)
	return out, nil
}
