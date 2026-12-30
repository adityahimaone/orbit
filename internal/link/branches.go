package link

// The branches of a folder, so that a card can start from one of them, and a fetch so that
// the list and the starting point are fresh.

import (
	"context"
	"errors"
	"regexp"
	"strings"
)

const maxBranches = 300

var branchRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/+@-]{0,199}$`)

// goodBranch keeps a name from being read as an option, a range or a path of its own.
func goodBranch(name string) bool {
	return branchRe.MatchString(name) && !strings.Contains(name, "..") && !strings.Contains(name, "@{") &&
		!strings.Contains(name, "//") && !strings.HasSuffix(name, "/") && !strings.HasSuffix(name, ".lock")
}

// tip is the commit a card starts from. The remote's branch is taken when it has everything
// the local one has, so that a branch nobody pulled is still fresh after a fetch.
func (g git) tip(ctx context.Context, dir, branch string) (string, error) {
	if !goodBranch(branch) {
		return "", errors.New("there is no such branch")
	}
	local, errLocal := g.run(ctx, dir, "rev-parse", "--verify", "--quiet", "refs/heads/"+branch+"^{commit}")
	remote, errRemote := g.run(ctx, dir, "rev-parse", "--verify", "--quiet", "refs/remotes/origin/"+branch+"^{commit}")
	switch {
	case errRemote == nil && errLocal != nil:
		return remote, nil
	case errRemote == nil:
		if _, err := g.run(ctx, dir, "merge-base", "--is-ancestor", strings.TrimSpace(local), strings.TrimSpace(remote)); err == nil {
			return remote, nil
		}
		return local, nil
	case errLocal == nil:
		return local, nil
	}
	return "", errors.New("there is no such branch: " + branch)
}

// Branch is one branch of a folder.
type Branch struct {
	Name string `json:"name"`
	Date string `json:"date"`
	// Local is false for a branch that only the remote has.
	Local bool `json:"local,omitempty"`
}

// Branches lists the branches of a workspace, newest first. With fetch, it asks origin first.
func (r *Runner) Branches(ctx context.Context, workspace string, fetch bool) (map[string]any, error) {
	w, ok := r.workspace(workspace)
	if !ok {
		return nil, &Error{Code: "not_shared"}
	}
	git := r.trees.git
	if fetch {
		// The message of git can hold the address with a token in it, so it stays here.
		if _, err := git.run(ctx, w.Path, "-c", "protocol.ext.allow=never", "fetch", "--prune", "--no-tags", "--no-recurse-submodules", "origin"); err != nil {
			return nil, &Error{Code: "fetch_failed"}
		}
	}
	out, err := git.run(ctx, w.Path, "for-each-ref", "--sort=-committerdate", "--format=%(refname)%09%(committerdate:short)", "refs/heads", "refs/remotes/origin")
	if err != nil {
		return nil, &Error{Code: "no_git"}
	}
	list, at := []Branch{}, map[string]int{}
	for _, line := range strings.Split(out, "\n") {
		ref, date, _ := strings.Cut(strings.TrimSpace(line), "\t")
		name, local := strings.CutPrefix(ref, "refs/heads/")
		if !local {
			name, _ = strings.CutPrefix(ref, "refs/remotes/origin/")
		}
		// The branches Orbit made for cards are not something to start from.
		if name == "HEAD" || strings.HasPrefix(name, "sy/") || strings.HasPrefix(name, "orbit/") || !goodBranch(name) {
			continue
		}
		if i, seen := at[name]; seen {
			list[i].Local = list[i].Local || local
		} else if len(list) < maxBranches {
			at[name] = len(list)
			list = append(list, Branch{Name: name, Date: date, Local: local})
		}
	}
	current, err := git.run(ctx, w.Path, "branch", "--show-current")
	if err != nil {
		current = ""
	}
	return map[string]any{"branches": list, "current": strings.TrimSpace(current), "fetched": fetch}, nil
}
