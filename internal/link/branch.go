package link

// Every run of a card works on a branch of its own, orbit/<card>/<run>, in the card's worktree.
// The folder stays where it is, because a harness finds its session by it. What a run left is
// also kept under refs/orbit/run/<card>/<run>, so a later run never writes over it.

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// A worktree that no one has used for this long is taken away. Nothing in it is lost.
const treeKept = 7 * 24 * time.Hour

func runBranch(card, run string) string { return "orbit/" + card + "/" + run }

// keptRef points at the branch of a card that was last approved.
func keptRef(card string) string { return "refs/orbit/kept/" + card }

// kept is the branch of a card that was approved, or the one older versions made.
func (s trees) kept(ctx context.Context, repo, card string) string {
	if ref, err := s.git.run(ctx, repo, "symbolic-ref", "-q", keptRef(card)); err == nil {
		name := strings.TrimPrefix(strings.TrimSpace(ref), "refs/heads/")
		if _, err := s.git.run(ctx, repo, "rev-parse", "--verify", "-q", "refs/heads/"+name); err == nil {
			return name
		}
	}
	if _, err := s.git.run(ctx, repo, "rev-parse", "--verify", "-q", "refs/heads/sy/"+card); err == nil {
		return "sy/" + card
	}
	return ""
}

// next puts the worktree on the branch of a new run. No file changes: only the name does.
func (s trees) next(ctx context.Context, workspace, card, run string, t *tree) error {
	branch := runBranch(card, run)
	if t.Branch == branch {
		return nil
	}
	if _, err := s.git.in(ctx, *t, "update-ref", "refs/heads/"+branch, "HEAD"); err != nil {
		return err
	}
	if _, err := s.git.in(ctx, *t, "symbolic-ref", "HEAD", "refs/heads/"+branch); err != nil {
		return err
	}
	t.Branch = branch
	return s.save(workspace, card, *t)
}

// snapshot commits what the worktree holds now, off every branch.
func (s trees) snapshot(ctx context.Context, t tree, ref, message string) (string, error) {
	if err := s.stage(ctx, t); err != nil {
		return "", err
	}
	written, err := s.git.in(ctx, t, "write-tree")
	if err != nil {
		return "", err
	}
	commit, err := s.git.in(ctx, t, "commit-tree", strings.TrimSpace(written), "-p", "HEAD", "-m", message)
	if err != nil {
		return "", err
	}
	commit = strings.TrimSpace(commit)
	_, err = s.git.in(ctx, t, "update-ref", ref, commit)
	return commit, err
}

// drop deletes the branches of the runs of a card, except the one that was approved.
func (s trees) drop(ctx context.Context, repo, card string) {
	kept := s.kept(ctx, repo, card)
	out, err := s.git.run(ctx, repo, "for-each-ref", "--format=%(refname:short)", "refs/heads/orbit/"+card+"/")
	if err != nil {
		return
	}
	for _, b := range append(strings.Fields(out), "sy/"+card) {
		if b != kept {
			_, _ = s.git.run(ctx, repo, "branch", "-D", b)
		}
	}
}

// expire takes the worktree away and remembers what was in it, so that it can come back.
func (s trees) expire(ctx context.Context, workspace, card string, t tree) error {
	if err := t.mend(); err != nil {
		return err
	}
	commit, err := s.snapshot(ctx, t, "refs/orbit/expired/"+card, "orbit: worktree expired")
	if err != nil {
		return err
	}
	if _, err := s.git.run(ctx, t.Repo, "worktree", "remove", "--force", t.Dir); err != nil {
		return err
	}
	t.Expired = commit
	return s.save(workspace, card, t)
}

// restore makes the worktree of a card again, with the changes it had and nothing committed.
func (s trees) restore(ctx context.Context, workspace, card string, t tree) (tree, error) {
	_, _ = s.git.run(ctx, t.Repo, "worktree", "prune")
	_ = os.RemoveAll(t.Dir)
	if _, err := s.git.run(ctx, t.Repo, "worktree", "add", "--force", t.Dir, t.Branch); err != nil {
		return t, err
	}
	gitDir, err := s.git.run(ctx, t.Dir, "rev-parse", "--absolute-git-dir")
	if err != nil {
		return t, err
	}
	t.GitDir = strings.TrimSpace(gitDir)
	if _, err := s.git.in(ctx, t, "read-tree", "--reset", "-u", t.Expired); err != nil {
		return t, err
	}
	if _, err := s.git.in(ctx, t, "reset", "-q"); err != nil {
		return t, err
	}
	// What git ignores, such as installed packages, did not come back.
	t.Expired, t.Unready = "", t.Setup
	return t, s.save(workspace, card, t)
}

// sweep expires the worktrees that have not been used for long. busy says which are in use.
func (s trees) sweep(ctx context.Context, now time.Time, busy func(key string) (release func(), ok bool)) {
	files, _ := filepath.Glob(filepath.Join(s.dir, "*", "c_*.json"))
	for _, f := range files {
		st, err := os.Stat(f)
		if err != nil || now.Sub(st.ModTime()) < treeKept {
			continue
		}
		card, workspace := strings.TrimSuffix(filepath.Base(f), ".json"), filepath.Base(filepath.Dir(f))
		t, ok := s.read(workspace, card)
		if !ok || t.Expired != "" || !cardRe.MatchString(card) {
			continue
		}
		release, ok := busy(workspace + "/" + card)
		if !ok {
			continue
		}
		if err := s.expire(ctx, workspace, card, t); err != nil {
			slog.Warn("could not expire a worktree", "card", card, "error", err)
		}
		release()
	}
}
