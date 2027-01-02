package link

// What happens to an approved branch: merged into what the folder has checked out, applied to it
// without a commit, or turned into a pull request. Only where link.json allows it, and never by
// force: anything that would write over the owner's own work is refused.

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

var pullURL = regexp.MustCompile(`https://github\.com/[\w.-]+/[\w.-]+/pull/\d+`)

// ready gives the approved branch of a card and where the folder's repository is.
func (r *Runner) ready(ctx context.Context, w Workspace, card string) (top, branch string, err error) {
	if !w.Merge {
		return "", "", &Error{Code: "merge_off"}
	}
	branch = r.trees.kept(ctx, w.Path, card)
	found, err := r.trees.git.run(ctx, w.Path, "rev-parse", "--show-toplevel")
	if err != nil || branch == "" {
		return "", "", &Error{Code: "merge_nothing"}
	}
	return strings.TrimSpace(found), branch, nil
}

// merge brings the branch into the one checked out. It is tried, and checked, in a worktree of
// its own first, so that a conflict or a failing check leaves the folder as it was. With a name
// in into that is not checked out, that branch moves and the folder's files stay as they are.
func (r *Runner) merge(ctx context.Context, w Workspace, card, into string) (map[string]any, error) {
	top, branch, err := r.ready(ctx, w, card)
	if err != nil {
		return nil, err
	}
	git := r.trees.git
	target, err := git.run(ctx, top, "symbolic-ref", "--short", "-q", "HEAD")
	target = strings.TrimSpace(target)
	here, at := into == "" || into == target, "HEAD"
	switch {
	case here && err != nil:
		return nil, &Error{Code: "merge_detached"}
	case !here:
		ref := "refs/heads/" + into
		if !goodBranch(into) || branch == into {
			return nil, &Error{Code: "merge_nothing"}
		}
		if _, err := git.run(ctx, top, "rev-parse", "--verify", "--quiet", ref); err != nil {
			// Only origin has it so far.
			if _, err := git.run(ctx, top, "branch", "--track", into, "refs/remotes/origin/"+into); err != nil {
				return nil, &Error{Code: "merge_nothing"}
			}
		}
		if git.checkedOut(ctx, top, into, "") {
			return nil, &Error{Code: "merge_elsewhere"}
		}
		target = into
		if at, err = git.run(ctx, top, "rev-parse", "--verify", ref); err != nil {
			return nil, &Error{Code: "server_failed"}
		}
		at = strings.TrimSpace(at)
	}
	done := map[string]any{"branch": branch, "merged": true, "into": target}
	if _, err := git.run(ctx, top, "merge-base", "--is-ancestor", branch, at); err == nil {
		return done, nil
	}
	if !here {
	} else if dirty, err := git.run(ctx, top, "--no-optional-locks", "status", "--porcelain", "--untracked-files=no"); err != nil || dirty != "" {
		return nil, &Error{Code: "merge_dirty"}
	}
	trial, err := os.MkdirTemp("", "orbit-merge-*")
	if err != nil {
		return nil, &Error{Code: "server_failed"}
	}
	defer os.RemoveAll(trial)
	if _, err := git.run(ctx, top, "worktree", "add", "--detach", trial, at); err != nil {
		return nil, &Error{Code: "server_failed"}
	}
	defer func() { _, _ = git.run(context.WithoutCancel(ctx), top, "worktree", "remove", "--force", trial) }()
	if _, err := git.run(ctx, trial, "merge", "--no-ff", "--no-edit", "-m", "orbit: merge "+branch, branch); err != nil {
		return nil, &Error{Code: "merge_conflict"}
	}
	if len(w.Checks) > 0 {
		prefix, err := git.run(ctx, w.Path, "rev-parse", "--show-prefix")
		if err != nil {
			return nil, &Error{Code: "server_failed"}
		}
		dir := filepath.Join(trial, filepath.FromSlash(strings.TrimSpace(prefix)))
		for _, line := range append(append([]string{}, w.Setup...), w.Checks...) {
			if !check(ctx, dir, line, r.strip).OK {
				return nil, &Error{Code: "merge_checks"}
			}
		}
	}
	commit, err := git.run(ctx, trial, "rev-parse", "HEAD")
	if err != nil {
		return nil, &Error{Code: "server_failed"}
	}
	if !here {
		// With the old value named: if the branch moved on meanwhile, nothing happens.
		if _, err := git.run(ctx, top, "update-ref", "refs/heads/"+into, strings.TrimSpace(commit), at); err != nil {
			return nil, &Error{Code: "merge_moved"}
		}
		return done, nil
	}
	// Only forward: if the folder moved on meanwhile, nothing happens.
	if _, err := git.run(ctx, top, "merge", "--ff-only", strings.TrimSpace(commit)); err != nil {
		return nil, &Error{Code: "merge_moved"}
	}
	return done, nil
}

// apply puts the changes of the branch into the folder's files, with nothing committed.
func (r *Runner) apply(ctx context.Context, w Workspace, card string) (map[string]any, error) {
	top, branch, err := r.ready(ctx, w, card)
	if err != nil {
		return nil, err
	}
	git := r.trees.git
	from, err := git.run(ctx, top, "merge-base", "HEAD", branch)
	if err != nil {
		return nil, &Error{Code: "merge_conflict"}
	}
	patch, err := git.run(ctx, top, "diff", "--binary", "--full-index", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", strings.TrimSpace(from), branch)
	if err != nil || len(patch) > maxDiff {
		return nil, &Error{Code: "server_failed"}
	}
	if patch == "" {
		return map[string]any{"branch": branch, "applied": true}, nil
	}
	f, err := os.CreateTemp("", "orbit-apply-*.patch")
	if err != nil {
		return nil, &Error{Code: "server_failed"}
	}
	defer os.Remove(f.Name())
	_, err = f.WriteString(patch)
	if err = errors.Join(err, f.Close()); err != nil {
		return nil, &Error{Code: "server_failed"}
	}
	// git applies the whole patch or none of it.
	if _, err := git.run(ctx, top, "apply", "--whitespace=nowarn", f.Name()); err != nil {
		return nil, &Error{Code: "apply_conflict"}
	}
	return map[string]any{"branch": branch, "applied": true}, nil
}

// pr pushes the branch and opens a pull request with the owner's own gh, when there is one.
// Without it, or for an office folder, the push alone is done and the compare page is given.
func (r *Runner) pr(ctx context.Context, w Workspace, card, title string) (map[string]any, error) {
	out, err := r.push(ctx, w, card)
	if err != nil || w.local() || out["compare"] == "" {
		return out, err
	}
	bin, err := exec.LookPath("gh")
	if err != nil {
		for _, p := range []string{"/opt/homebrew/bin/gh", "/usr/local/bin/gh"} {
			if _, e := os.Stat(p); e == nil {
				bin, err = p, nil
				break
			}
		}
	}
	if err != nil {
		return out, nil
	}
	said := &tail{max: 2000}
	cmd := exec.CommandContext(ctx, bin, "pr", "create", "--head", out["branch"].(string), "--title", title, "--body", "Made by an agent run from Orbit.")
	cmd.Dir, cmd.Env = w.Path, append(harnessEnv(bin, r.strip), "GH_PROMPT_DISABLED=1")
	cmd.Stdout, cmd.Stderr = said, said
	group(cmd)
	// A pull request that is there already is said with its address too.
	_ = cmd.Run()
	if url := pullURL.FindString(string(said.b)); url != "" {
		out["compare"] = url
	}
	return out, nil
}
