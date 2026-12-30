package link

// Push sends the branch of a card to the folder's own remote. Only a branch that Orbit made,
// only where link.json allows it, never the default branch and never with force.

import (
	"context"
	"regexp"
	"strings"
)

var github = regexp.MustCompile(`^(?:https://(?:[^@/]+@)?github\.com/|git@github\.com:|ssh://git@github\.com/)([A-Za-z0-9._-]+)/([A-Za-z0-9._-]+?)(?:\.git)?/?$`)

// compareURL is where a pushed branch can be turned into a pull request, for GitHub.
func compareURL(remote, branch string) string {
	m := github.FindStringSubmatch(remote)
	if m == nil {
		return ""
	}
	return "https://github.com/" + m[1] + "/" + m[2] + "/compare/" + branch + "?expand=1"
}

func (r *Runner) push(ctx context.Context, w Workspace, card string) (map[string]any, error) {
	if !w.Push {
		return nil, &Error{Code: "push_off"}
	}
	git := r.trees.git
	// The branch is the one approved for this card, so no other can be asked for.
	branch := r.trees.kept(ctx, w.Path, card)
	if branch == "" {
		return nil, &Error{Code: "push_failed"}
	}
	remote, err := git.run(ctx, w.Path, "remote", "get-url", "--push", "origin")
	if err != nil {
		return nil, &Error{Code: "no_remote"}
	}
	remote = strings.TrimSpace(remote)
	if (!w.local() && office.MatchString(remote)) || w.refuses(remote) {
		return nil, &Error{Code: "push_off"}
	}
	ref := "refs/heads/" + branch
	if _, err := git.run(ctx, w.Path, "-c", "protocol.ext.allow=never", "push", "--porcelain", "origin", ref+":"+ref); err != nil {
		// The message of git can hold the address with a token in it, so it stays here.
		return nil, &Error{Code: "push_failed"}
	}
	compare := compareURL(remote, branch)
	if w.local() {
		compare = ""
	}
	return map[string]any{"branch": branch, "pushed": true, "compare": compare}, nil
}
