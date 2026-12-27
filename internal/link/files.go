package link

// The names of the files of a folder, so that a task can point at one. Names only, and none
// that usually holds a secret.

import (
	"context"
	"io/fs"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

const maxNames = 3000

var (
	secretName = regexp.MustCompile(`(?i)(^|/)(\.env[^/]*|\.npmrc|\.netrc|id_[a-z0-9]+(\.pub)?|[^/]*\.(pem|key|p12|pfx|keystore)|[^/]*(secret|credential|password)[^/]*)$`)
	skipDirs   = []string{".git", "node_modules", "vendor", "dist", "build", ".next", ".venv", attachDir}
)

// Files lists what is in a workspace: what git tracks or would, or else the folder itself.
func (r *Runner) Files(ctx context.Context, workspace string) (map[string]any, error) {
	w, ok := r.workspace(workspace)
	if !ok {
		return nil, &Error{Code: "not_shared"}
	}
	var names []string
	add := func(p string) bool {
		if p != "" && len(p) <= 200 && !secretName.MatchString(p) {
			names = append(names, p)
		}
		return len(names) < maxNames
	}
	if out, err := r.trees.git.run(ctx, w.Path, "ls-files", "-z", "--cached", "--others", "--exclude-standard"); err == nil {
		for _, p := range strings.Split(out, "\x00") {
			if !add(p) {
				break
			}
		}
	} else {
		_ = filepath.WalkDir(w.Path, func(p string, d fs.DirEntry, err error) error {
			switch {
			case err != nil || ctx.Err() != nil:
				return fs.SkipDir
			case d.IsDir() && p != w.Path && slices.Contains(skipDirs, d.Name()):
				return fs.SkipDir
			case d.Type().IsRegular():
				rel, err := filepath.Rel(w.Path, p)
				if err == nil && !add(filepath.ToSlash(rel)) {
					return fs.SkipAll
				}
			}
			return nil
		})
	}
	slices.Sort(names)
	return map[string]any{"files": names}, nil
}
