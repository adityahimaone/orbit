package link

// Opening the work of a card on this computer, where the owner reads what Orbit is not told.

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"
)

// The code editors of a Mac that are tried, in this order.
var editors = []string{"Zed", "Visual Studio Code", "Cursor", "Windsurf", "Sublime Text"}

// show starts the program that shows files. A variable, so that tests open nothing.
var show = func(ctx context.Context, paths []string) error {
	switch runtime.GOOS {
	case "darwin":
		// An editor when there is one, else the Finder and the default programs.
		for _, app := range editors {
			if exec.CommandContext(ctx, "open", append([]string{"-a", app}, paths...)...).Run() == nil {
				return nil
			}
		}
		return exec.CommandContext(ctx, "open", paths...).Run()
	case "windows":
		return exec.CommandContext(ctx, "explorer", paths[0]).Start()
	}
	return exec.CommandContext(ctx, "xdg-open", paths[0]).Start()
}

// open writes the changes of a card to a file and shows it with the worktree and the run log.
// The paths are made here from the card; none comes from Orbit.
func (r *Runner) open(ctx context.Context, w Workspace, card string) (map[string]any, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var paths []string
	kept := r.localLog(w.ID, Spec{Card: card})
	if t, ok := r.trees.load(w.ID, card); ok {
		diff, err := r.trees.diff(ctx, t)
		file := filepath.Join(filepath.Dir(kept), card+".diff")
		if err == nil {
			if err = os.MkdirAll(filepath.Dir(file), 0o700); err == nil {
				err = os.WriteFile(file, []byte(diff), 0o600)
			}
		}
		paths = append(paths, t.work())
		if err == nil {
			paths = append(paths, file)
		}
	}
	if _, err := os.Stat(kept); err == nil {
		paths = append(paths, kept)
	}
	if len(paths) == 0 {
		return nil, &Error{Code: "nothing_to_open"}
	}
	if err := show(ctx, paths); err != nil {
		return nil, &Error{Code: "server_failed"}
	}
	return map[string]any{"opened": true}, nil
}
