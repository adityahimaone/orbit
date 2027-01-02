package link

// A card gets its own worktree on a branch of its own, so that a harness never works in the
// checkout that the owner is using, and what it changed can be read before it is kept.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

var cardRe = regexp.MustCompile(`^c_[A-Za-z0-9_-]{11}$`)

const maxDiff = 512 * 1024

// tree is what is remembered about the worktree of a card. It is kept outside the worktree: a
// harness can write every file inside, the one that says where git's data is included, and
// git would run programs that such data names.
type tree struct {
	Repo   string `json:"repo"`
	Dir    string `json:"dir"`
	GitDir string `json:"git_dir"`
	Prefix string `json:"prefix"` // the workspace inside the repository
	Base   string `json:"base"`
	Branch string `json:"branch"`
	// Unready: the folder's setup commands have not run through here yet. No harness has
	// worked here while it is set.
	Unready bool `json:"unready,omitempty"`
	// Setup: the folder has setup commands, to run again in a worktree that came back.
	Setup bool `json:"setup,omitempty"`
	// Target is the name the branch gets when the work is kept.
	Target string `json:"target,omitempty"`
	// Expired is the commit that holds the files of a worktree that was taken away.
	Expired string `json:"expired,omitempty"`
}

// work is where the harness runs.
func (t tree) work() string { return filepath.Join(t.Dir, filepath.FromSlash(t.Prefix)) }

type git struct{ strip []string }

func (g git) run(ctx context.Context, dir string, args ...string) (string, error) {
	bin, err := exec.LookPath("git")
	if err != nil {
		for _, p := range []string{"/usr/bin/git", "/opt/homebrew/bin/git", "/usr/local/bin/git", filepath.Join(os.Getenv("PROGRAMFILES"), "Git", "cmd", "git.exe")} {
			if _, e := os.Stat(p); e == nil {
				bin, err = p, nil
				break
			}
		}
	}
	if err != nil {
		return "", errors.New("git is not installed")
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	// No hooks and no watcher: nothing of the repository is run by these calls.
	cmd := exec.CommandContext(ctx, bin, append([]string{"-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "diff.ignoreSubmodules=all", "-c", "core.quotePath=false"}, args...)...)
	cmd.Dir = dir
	// No one is there to type a password, so git says it needs one and stops.
	cmd.Env = append(harnessEnv(bin, g.strip), "GIT_TERMINAL_PROMPT=0")
	group(cmd)
	out, complaints := &limited{max: maxDiff}, &tail{}
	cmd.Stdout, cmd.Stderr = out, complaints
	if err := cmd.Run(); err != nil {
		return "", errors.New(strings.TrimSpace(string(complaints.b)) + " " + err.Error())
	}
	return string(out.b), nil
}

// limited keeps the beginning of what is written to it.
type limited struct {
	b   []byte
	max int
}

func (l *limited) Write(p []byte) (int, error) {
	if room := l.max + 1 - len(l.b); room > 0 {
		l.b = append(l.b, p[:min(room, len(p))]...)
	}
	return len(p), nil
}

// in runs git on the worktree of a card, without reading where its data is from inside it.
func (g git) in(ctx context.Context, t tree, args ...string) (string, error) {
	return g.run(ctx, t.Dir, append([]string{"--git-dir=" + t.GitDir, "--work-tree=" + t.Dir}, args...)...)
}

type trees struct {
	dir string
	git git
}

func (s trees) file(workspace, card string) string {
	return filepath.Join(s.dir, workspace, card+".json")
}

// read gives what is remembered about the worktree of a card.
func (s trees) read(workspace, card string) (tree, bool) {
	var t tree
	b, err := os.ReadFile(s.file(workspace, card))
	return t, err == nil && json.Unmarshal(b, &t) == nil
}

// load gives the worktree of a card, and makes it again when it had expired.
func (s trees) load(workspace, card string) (tree, bool) {
	t, ok := s.read(workspace, card)
	if !ok {
		return t, false
	}
	if t.Expired != "" {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		var err error
		if t, err = s.restore(ctx, workspace, card, t); err != nil {
			slog.Warn("could not bring a worktree back", "card", card, "error", err)
			return t, false
		}
	}
	st, err := os.Stat(t.Dir)
	return t, err == nil && st.IsDir()
}

// open gives the worktree of a card, and makes it the first time from the branch named, or
// else from what is checked out. With the id of a run, the run gets a branch of its own.
// isRepo is false for a folder without git or without a first commit: the harness then works
// in the folder itself.
func (s trees) open(ctx context.Context, w Workspace, card, base string, run ...string) (t tree, isRepo bool, err error) {
	if t, ok := s.load(w.ID, card); ok {
		if err := t.mend(); err != nil {
			return t, true, err
		}
		t.Setup = len(w.Setup) > 0
		if len(run) > 0 {
			if err := s.next(ctx, w.ID, card, run[0], &t); err != nil {
				return t, true, err
			}
		}
		return t, true, s.save(w.ID, card, t)
	}
	found, err := s.git.run(ctx, w.Path, "rev-parse", "--show-toplevel", "--show-prefix")
	if err != nil {
		return t, false, nil
	}
	head, err := s.git.run(ctx, w.Path, "rev-parse", "--verify", "HEAD")
	if err != nil {
		return t, false, nil
	}
	if commit, ok := strings.CutPrefix(base, "@"); ok {
		head = commit
	} else if base != "" {
		if head, err = s.git.tip(ctx, w.Path, base); err != nil {
			return t, true, err
		}
	}
	lines := strings.Split(found, "\n")
	t = tree{Repo: lines[0], Base: strings.TrimSpace(head), Branch: "sy/" + card, Dir: filepath.Join(s.dir, w.ID, card)}
	if len(lines) > 1 {
		t.Prefix = strings.TrimSpace(lines[1])
	}
	if err := os.MkdirAll(filepath.Dir(t.Dir), 0o700); err != nil {
		return t, true, err
	}
	_, _ = s.git.run(ctx, t.Repo, "worktree", "prune")
	_ = os.RemoveAll(t.Dir)
	// What was approved on this card before is gone on with.
	from, before := t.Base, s.kept(ctx, t.Repo, card)
	if before != "" {
		from = before
	}
	args := []string{"worktree", "add", "-b", t.Branch, t.Dir, from}
	if len(run) > 0 {
		t.Branch = runBranch(card, run[0])
		args = []string{"worktree", "add", "-B", t.Branch, t.Dir, from}
	} else if before == t.Branch {
		args = []string{"worktree", "add", t.Dir, t.Branch}
	}
	if _, err := s.git.run(ctx, t.Repo, args...); err != nil {
		return t, true, err
	}
	gitDir, err := s.git.run(ctx, t.Dir, "rev-parse", "--absolute-git-dir")
	if err != nil {
		return t, true, err
	}
	t.GitDir = strings.TrimSpace(gitDir)
	t.Unready, t.Setup = len(w.Setup) > 0, len(w.Setup) > 0
	return t, true, s.save(w.ID, card, t)
}

func (s trees) save(workspace, card string, t tree) error {
	b, err := json.Marshal(t)
	if err != nil {
		return err
	}
	return os.WriteFile(s.file(workspace, card), b, 0o600)
}

// mend puts back the file that points from the worktree to git's data, in case the harness
// changed it. Git refuses to remove a worktree without it, and the harness's own git needs it.
func (t tree) mend() error {
	file := filepath.Join(t.Dir, ".git")
	if err := os.RemoveAll(file); err != nil {
		return err
	}
	return os.WriteFile(file, []byte("gitdir: "+t.GitDir+"\n"), 0o600)
}

// stage adds everything, so that new files show in the diff. Attachments stay out.
func (s trees) stage(ctx context.Context, t tree) error {
	_, err := s.git.in(ctx, t, "add", "-A", "--", ".", ":(exclude,glob)**/"+attachDir+"/**", ":(exclude,glob)**/"+agyPlugin+"/**")
	return err
}

// The lines that say what a diff does not show. The pages and the veil read them.
const (
	diffCut     = "… the diff goes on, read it on the computer\n" // not every file is listed
	diffOmitted = "orbit-omitted: "                               // lines added and removed of a file without its lines
)

const (
	maxPatch   = maxDiff / 2 // of one file
	maxPatches = 300         // files whose lines are read
)

// How a diff is asked for, the same for reading it and for keeping parts of it.
var diffArgs = []string{"diff", "--cached", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=all", "--src-prefix=a/", "--dst-prefix=b/"}

type change struct {
	path     string
	add, del int
	patch    string
}

// diff is every changed file, each with its lines when they fit. The list comes from the counts,
// so one large file can not push another out of it.
func (s trees) diff(ctx context.Context, t tree) (string, error) {
	if err := s.stage(ctx, t); err != nil {
		return "", err
	}
	args := slices.Clip(diffArgs)
	stat, err := s.git.in(ctx, t, append(args, "--numstat", "-z", t.Base)...)
	if err != nil {
		return "", err
	}
	records := strings.Split(stat, "\x00")
	// The last one is empty, or a record that was cut off.
	cut := len(stat) > maxDiff || records[len(records)-1] != ""
	var files []change
	for _, r := range records[:len(records)-1] {
		f := strings.SplitN(r, "\t", 3)
		if len(f) != 3 || strings.ContainsAny(f[2], "\n\r") {
			cut = true
			continue
		}
		add, _ := strconv.Atoi(f[0]) // "-" for a binary file
		del, _ := strconv.Atoi(f[1])
		files = append(files, change{path: f[2], add: add, del: del})
	}
	// Room for the name of every file first, then lines, smallest change first.
	room := maxDiff
	for _, f := range files {
		room -= len(omitted(f))
	}
	order := make([]int, len(files))
	for i := range order {
		order[i] = i
	}
	slices.SortStableFunc(order, func(a, b int) int { return (files[a].add + files[a].del) - (files[b].add + files[b].del) })
	for _, i := range order[:min(len(order), maxPatches)] {
		patch, err := s.git.in(ctx, t, append(args, t.Base, "--", ":(literal)"+files[i].path)...)
		if err != nil {
			return "", err
		}
		patch = strings.ToValidUTF8(patch, "")
		if more := len(patch) - len(omitted(files[i])); len(patch) <= maxPatch && more <= room {
			files[i].patch = patch
			room -= max(more, 0)
		}
	}
	var out strings.Builder
	for _, f := range files {
		if f.patch == "" {
			out.WriteString(omitted(f))
		} else {
			out.WriteString(f.patch)
		}
		if out.Len() > maxDiff {
			cut = true
			break
		}
	}
	text := out.String()
	if len(text) > maxDiff {
		text = text[:strings.LastIndexByte(text[:maxDiff], '\n')+1]
	}
	if cut {
		text += diffCut
	}
	return text, nil
}

func omitted(f change) string {
	return fmt.Sprintf("diff --git a/%s b/%s\n%s%d %d\n", f.path, f.path, diffOmitted, f.add, f.del)
}

// leave keeps everything a card changed under a ref of its own, before files are dropped from it.
func (s trees) leave(ctx context.Context, t tree, card string) error {
	_, err := s.snapshot(ctx, t, fmt.Sprintf("refs/orbit/left/%s/%d", card, time.Now().UnixNano()), "orbit: before review")
	return err
}

// keep commits what the harness changed to the branch of the card and removes the worktree.
// With paths, only those files are kept, and with picks only some hunks of a file: the rest is
// put back to what it was.
var errMarks = errors.New("conflict marks are left in the files")

// marked says whether a change adds the lines git writes around a conflict.
func (s trees) marked(ctx context.Context, t tree, what ...string) (bool, error) {
	out, err := s.git.in(ctx, t, append([]string{"diff", "-U0", "--no-color", "--no-ext-diff", "--no-textconv"}, what...)...)
	if err != nil {
		return false, err
	}
	return markRe.MatchString(out), nil
}

// Git names a side after its marks, so a line of "=" under a heading is not taken for one.
var markRe = regexp.MustCompile(`(?m)^\+(<<<<<<<|>>>>>>>) `)

func (s trees) keep(ctx context.Context, workspace, card, message string, paths []string, picks ...Pick) (branch, commit string, err error) {
	t, ok := s.load(workspace, card)
	if !ok {
		return "", "", nil
	}
	if err := s.stage(ctx, t); err != nil {
		return "", "", err
	}
	if paths != nil || len(picks) > 0 {
		// What is not kept stays in the repository, under a ref of its own.
		if err := s.leave(ctx, t, card); err != nil {
			return "", "", err
		}
		changed, err := s.git.in(ctx, t, "diff", "--cached", "--name-only", "-z", "--no-renames", "--ignore-submodules=all", t.Base)
		if err != nil {
			return "", "", err
		}
		if len(changed) > maxDiff {
			return "", "", errors.New("too many files changed to keep only some of them")
		}
		names := strings.Split(changed, "\x00")
		// Every pick is checked before the first file is touched.
		for _, pick := range picks {
			if !slices.Contains(names, pick.Path) || (paths != nil && !slices.Contains(paths, pick.Path)) {
				return "", "", errMoved
			}
		}
		for _, pick := range picks {
			if err := s.pick(ctx, t, pick); err != nil {
				return "", "", err
			}
		}
		for _, p := range names {
			if p == "" || paths == nil || slices.Contains(paths, p) {
				continue
			}
			// ":(literal)" keeps a file name from being read as a pattern.
			if _, err := s.git.in(ctx, t, "reset", "-q", t.Base, "--", ":(literal)"+p); err != nil {
				return "", "", err
			}
		}
	}
	if marked, err := s.marked(ctx, t, "--cached", t.Base); err != nil {
		return "", "", err
	} else if marked {
		return "", "", errMarks
	}
	if _, err := s.git.in(ctx, t, "diff", "--cached", "--quiet", "--ignore-submodules=all"); err != nil {
		if _, err := s.git.in(ctx, t, "commit", "--no-verify", "-m", message); err != nil {
			return "", "", err
		}
	} else if last, err := s.git.in(ctx, t, "log", "-1", "--format=%s"); err == nil && strings.HasPrefix(last, joinSaid) {
		// A card of parts is named after itself, not after the part that was joined last.
		if _, err := s.git.in(ctx, t, "commit", "--no-verify", "--allow-empty", "-m", message); err != nil {
			return "", "", err
		}
	}
	head, err := s.git.in(ctx, t, "rev-parse", "HEAD")
	if err != nil {
		return "", "", err
	}
	if t.Target != "" {
		t.Branch = s.named(ctx, t, strings.TrimSpace(head))
	}
	if _, err := s.git.run(ctx, t.Repo, "symbolic-ref", keptRef(card), "refs/heads/"+t.Branch); err != nil {
		return "", "", err
	}
	return t.Branch, strings.TrimSpace(head), s.remove(ctx, workspace, card, t)
}

func (s trees) remove(ctx context.Context, workspace, card string, t tree) error {
	if err := t.mend(); err != nil {
		return err
	}
	if _, err := s.git.run(ctx, t.Repo, "worktree", "remove", "--force", t.Dir); err != nil {
		return err
	}
	return os.Remove(s.file(workspace, card))
}
