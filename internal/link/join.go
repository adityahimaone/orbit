package link

// Cards that belong together, and branches with a name of the owner's. A card that was split has
// a worktree of its own: each part starts from it and is joined into it when it is done, so the
// owner reads one change in the end. Nothing here touches a branch that somebody works on.

import (
	"context"
	"errors"
	"slices"
	"strings"
)

// parent gives the commit a part starts from: what is joined so far. It makes the worktree of
// the whole when there is none yet.
func (r *Runner) parent(ctx context.Context, w Workspace, s Spec) (string, error) {
	r.merging.Lock()
	defer r.merging.Unlock()
	t, ok := r.trees.load(w.ID, s.Parent)
	if !ok {
		var isRepo bool
		var err error
		if t, isRepo, err = r.trees.open(ctx, w, s.Parent, s.Base, s.ID); err != nil {
			return "", err
		}
		if !isRepo {
			return "", errors.New("parts need a folder with git")
		}
	}
	head, err := r.trees.git.in(ctx, t, "rev-parse", "HEAD")
	return "@" + strings.TrimSpace(head), err
}

// join merges the work of a part into the worktree of the whole, and takes the part's own away.
// On a conflict both stay as they were.
func (r *Runner) join(ctx context.Context, w Workspace, card string, v Verdict) (map[string]any, error) {
	if !cardRe.MatchString(v.Parent) || v.Parent == card {
		return nil, &Error{Code: "not_shared"}
	}
	r.merging.Lock()
	defer r.merging.Unlock()
	r.mu.Lock()
	key := w.ID + "/" + v.Parent
	if r.busy[key] {
		r.mu.Unlock()
		return nil, &Error{Code: "too_busy"}
	}
	r.busy[key] = true
	r.mu.Unlock()
	defer func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		r.busy[key] = false
	}()
	whole, ok := r.trees.load(w.ID, v.Parent)
	if !ok {
		return nil, &Error{Code: "merge_nothing"}
	}
	done := map[string]any{"branch": whole.Branch, "joined": true}
	part, ok := r.trees.load(w.ID, card)
	if !ok {
		return done, nil // joined before, and the answer got lost
	}
	failed := &Error{Code: "server_failed"}
	git := r.trees.git
	if err := errors.Join(whole.mend(), part.mend()); err != nil {
		return nil, failed
	}
	message := joinSaid + strings.TrimSpace(cut(strings.ReplaceAll(v.Title, "\n", " "), 200))
	commit, err := r.trees.snapshot(ctx, part, "refs/orbit/joined/"+card, message)
	if err != nil {
		return nil, failed
	}
	if err := r.trees.commit(ctx, whole, "orbit: work on the whole"); err != nil {
		return nil, failed
	}
	// A part that left a conflict unsettled is not taken into the whole.
	if marked, err := r.trees.marked(ctx, whole, "HEAD..."+commit); err != nil {
		return nil, failed
	} else if marked {
		return nil, &Error{Code: "conflict_marks"}
	}
	if _, err := git.in(ctx, whole, "merge", "--no-ff", "--no-edit", "--no-verify", "-m", message, commit); err != nil {
		if _, err := git.in(context.WithoutCancel(ctx), whole, "merge", "--abort"); err != nil {
			return nil, failed
		}
		return nil, &Error{Code: "merge_conflict"}
	}
	herdrEnd(ctx, card)
	if r.trees.remove(ctx, w.ID, card, part) == nil {
		r.trees.drop(ctx, part.Repo, card)
	}
	return done, nil
}

// joinSaid starts the message of a commit that joins one part.
const joinSaid = "orbit: join "

// commit puts everything a worktree holds on its branch, if there is anything.
func (s trees) commit(ctx context.Context, t tree, message string) error {
	if err := s.stage(ctx, t); err != nil {
		return err
	}
	if _, err := s.git.in(ctx, t, "diff", "--cached", "--quiet", "--ignore-submodules=all"); err == nil {
		return nil
	}
	_, err := s.git.in(ctx, t, "commit", "--no-verify", "-m", message)
	return err
}

// update brings the newest state of what a card starts from into its worktree. What conflicts
// is left in the files with git's marks, for the harness to settle. The card then starts from
// that state, so that it merges without a conflict later.
func (s trees) update(ctx context.Context, w Workspace, card, base string, t *tree) error {
	head, ok := strings.CutPrefix(base, "@")
	var err error
	switch {
	case ok:
	case base != "":
		head, err = s.git.tip(ctx, w.Path, base)
	default:
		head, err = s.git.run(ctx, w.Path, "rev-parse", "--verify", "HEAD")
	}
	if err != nil {
		return err
	}
	head = strings.TrimSpace(head)
	if _, err := s.git.in(ctx, *t, "merge-base", "--is-ancestor", head, "HEAD"); err == nil {
		return nil
	}
	if err := s.leave(ctx, *t, card); err != nil {
		return err
	}
	if err := s.commit(ctx, *t, "orbit: work so far"); err != nil {
		return err
	}
	if _, err := s.git.in(ctx, *t, "merge", "--no-commit", "--no-ff", head); err != nil {
		if left, e := s.git.in(ctx, *t, "ls-files", "--unmerged"); e != nil || left == "" {
			_, _ = s.git.in(ctx, *t, "merge", "--abort")
			return err
		}
	}
	if s.kept(ctx, t.Repo, card) != "" {
		// A branch that was kept, and maybe pushed, only goes forward.
		if err := s.stage(ctx, *t); err != nil {
			return err
		}
		if _, err := s.git.in(ctx, *t, "commit", "--no-verify", "-m", "orbit: bring in what changed meanwhile"); err != nil {
			return err
		}
	} else {
		for _, args := range [][]string{{"merge", "--quit"}, {"update-ref", "HEAD", head}, {"reset", "-q"}} {
			if _, err := s.git.in(ctx, *t, args...); err != nil {
				return err
			}
		}
	}
	t.Base = head
	return s.save(w.ID, card, *t)
}

// checkedOut says whether a branch is open in any worktree but the one given.
func (g git) checkedOut(ctx context.Context, repo, branch, but string) bool {
	out, err := g.run(ctx, repo, "worktree", "list", "--porcelain")
	if err != nil {
		return true
	}
	at := ""
	for _, line := range strings.Split(out, "\n") {
		if dir, ok := strings.CutPrefix(line, "worktree "); ok {
			at = dir
		}
		if line == "branch refs/heads/"+branch && (but == "" || realPath(at) != realPath(but)) {
			return true
		}
	}
	return false
}

// main says whether a branch is the one everybody builds on. Work gets there by a merge or a
// pull request only.
func (g git) main(ctx context.Context, repo, branch string) bool {
	if ref, err := g.run(ctx, repo, "symbolic-ref", "-q", "refs/remotes/origin/HEAD"); err == nil {
		return strings.TrimSpace(ref) == "refs/remotes/origin/"+branch
	}
	return slices.Contains([]string{"main", "master"}, branch)
}

// named gives kept work the name the owner chose: a new branch, or one that it goes straight on
// from. When that can not be done without writing over something, the work stays on its own branch.
func (s trees) named(ctx context.Context, t tree, head string) string {
	ref := "refs/heads/" + t.Target
	old, err := s.git.run(ctx, t.Repo, "rev-parse", "--verify", "--quiet", ref)
	old = strings.TrimSpace(old)
	if err != nil {
		old = ""
		// A branch that only origin has is gone on with, not made a second time.
		if remote, err := s.git.run(ctx, t.Repo, "rev-parse", "--verify", "--quiet", "refs/remotes/origin/"+t.Target); err == nil {
			if _, err := s.git.run(ctx, t.Repo, "merge-base", "--is-ancestor", strings.TrimSpace(remote), head); err != nil {
				return t.Branch
			}
		}
	} else if _, err := s.git.run(ctx, t.Repo, "merge-base", "--is-ancestor", old, head); err != nil || s.git.checkedOut(ctx, t.Repo, t.Target, t.Dir) {
		return t.Branch
	}
	if s.git.main(ctx, t.Repo, t.Target) {
		return t.Branch
	}
	// With the old value named, nothing that moved meanwhile is written over.
	if old == "" {
		old = strings.Repeat("0", len(head))
	}
	if _, err := s.git.run(ctx, t.Repo, "update-ref", ref, head, old); err != nil {
		return t.Branch
	}
	return t.Target
}
