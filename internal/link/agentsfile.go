package link

// AGENTS.md of a workspace: the standing instructions of a folder for every harness. Orbit
// can read and write this one file, of this one name. For an office folder it can do neither,
// since the words are part of the code.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

const (
	agentsName = "AGENTS.md"
	maxAgents  = 32 << 10
)

var errOfficeLocal = &Error{Code: "office_local"}

// readAgents gives the text of dir's AGENTS.md, "" when there is none. A link or anything that
// is not a plain file of a fair size is refused, so that no other file is read through it.
func readAgents(dir string) (string, bool, error) {
	file := filepath.Join(dir, agentsName)
	st, err := os.Lstat(file)
	if errors.Is(err, fs.ErrNotExist) {
		return "", false, nil
	}
	if err != nil || !st.Mode().IsRegular() || st.Size() > maxAgents {
		return "", false, &Error{Code: "agents_unreadable"}
	}
	b, err := os.ReadFile(file)
	if err != nil || !utf8.Valid(b) {
		return "", false, &Error{Code: "agents_unreadable"}
	}
	return string(b), true, nil
}

func agentsHash(text string) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:8])
}

// Agents reads AGENTS.md of a workspace, or writes it when content is given. base is the hash
// of what the writer read, so that a change made in the meantime is not lost.
func (r *Runner) Agents(_ context.Context, workspace string, content *string, base string) (map[string]any, error) {
	w, ok := r.workspace(workspace)
	if !ok {
		return nil, &Error{Code: "not_shared"}
	}
	if w.local() {
		return nil, errOfficeLocal
	}
	text, exists, err := readAgents(w.Path)
	if err != nil {
		return nil, err
	}
	if content != nil {
		if len(*content) > maxAgents || !utf8.ValidString(*content) {
			return nil, &Error{Code: "agents_too_long"}
		}
		if base != agentsHash(text) {
			return nil, &Error{Code: "agents_changed"}
		}
		file := filepath.Join(w.Path, agentsName)
		mode := fs.FileMode(0o644)
		if st, err := os.Lstat(file); err == nil {
			mode = st.Mode().Perm()
		}
		// Written beside it and renamed over it, so that half a file is never read.
		tmp, err := os.CreateTemp(w.Path, ".agents-*")
		if err != nil {
			return nil, &Error{Code: "server_failed"}
		}
		defer os.Remove(tmp.Name())
		_, err = tmp.WriteString(*content)
		if err = errors.Join(err, tmp.Chmod(mode), tmp.Close()); err == nil {
			err = os.Rename(tmp.Name(), file)
		}
		if err != nil {
			return nil, &Error{Code: "server_failed"}
		}
		text, exists = *content, true
	}
	return map[string]any{"content": text, "exists": exists, "hash": agentsHash(text)}, nil
}

// withAgents adds the folder's AGENTS.md to a task when the harness would not read the same
// one by itself: it was edited and not committed, or the card starts from an older branch, or
// the harness is Claude Code, which skips AGENTS.md when a CLAUDE.md is in any folder above.
func withAgents(prompt, harness, folder, dir string) string {
	now, ok, err := readAgents(folder)
	if err != nil || !ok || strings.TrimSpace(now) == "" {
		return prompt
	}
	if harness == "claude" {
		if b, err := os.ReadFile(filepath.Join(dir, "CLAUDE.md")); err == nil && strings.Contains(string(b), "@"+agentsName) {
			return prompt
		}
	} else if there, _, err := readAgents(dir); err == nil && there == now {
		return prompt
	}
	return prompt + "\n\nStanding instructions of this folder (its current AGENTS.md):\n" + now
}
