package link

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// Skill is one entry of the library in Orbit.
type Skill struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Body        string `json:"body"`
}

// Change is what a sync does, or would do, with one skill in one folder.
type Change struct{ Folder, Name, Action, Reason string }

const (
	Add    = "add"
	Update = "update"
	Remove = "remove"
	Skip   = "skip"
	// marker holds the checksum of the file that a sync wrote, so that it never touches another one.
	marker    = ".orbit"
	skillFile = "SKILL.md"
	maxSkill  = 256 * 1024
)

var skillName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)

// SkillFolders are the folders for all projects of the agents that are installed here.
func SkillFolders(home string) []string {
	var out []string
	for _, a := range [][2]string{
		{".claude", ".claude/skills"},               // Claude Code
		{".gemini/config", ".gemini/config/skills"}, // Antigravity
		{".codex", ".agents/skills"},                // Codex
	} {
		if s, err := os.Stat(filepath.Join(home, filepath.FromSlash(a[0]))); err == nil && s.IsDir() {
			out = append(out, filepath.Join(home, filepath.FromSlash(a[1])))
		}
	}
	return out
}

// text builds the file from three fields, so that Orbit can not add a field that gives an agent
// rights. It refuses commands that Claude Code runs while it loads a skill: a person who got
// into Orbit must not get a shell on this computer.
func (s Skill) text() (string, error) {
	if !skillName.MatchString(s.Name) || s.Description == "" || s.Body == "" || len(s.Body)+len(s.Description) > maxSkill {
		return "", errors.New("not a usable skill")
	}
	for _, run := range []string{"!`", "```!", "~~~!"} {
		if strings.Contains(s.Body, run) || strings.Contains(s.Description, run) {
			return "", errors.New("it runs a command when an agent loads it. Copy this one by hand if you trust it")
		}
	}
	d, err := json.Marshal(s.Description)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("---\nname: %s\ndescription: %s\n---\n\n%s\n", s.Name, d, s.Body), nil
}

func sum(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// SyncSkills makes folder hold these skills. It leaves every skill alone that it did not write
// itself, or that was changed here since. Without write it only says what it would do.
func SyncSkills(folder string, skills []Skill, write bool) ([]Change, error) {
	var out []Change
	want := map[string]bool{}
	for _, s := range skills {
		want[s.Name] = true
		c := Change{Folder: folder, Name: s.Name}
		text, err := s.text()
		if err != nil {
			// The name is not safe to use or show when it is the name that is wrong.
			if !skillName.MatchString(s.Name) {
				return out, errors.New("Orbit sent a skill with a name that is not allowed")
			}
			c.Action, c.Reason = Skip, err.Error()
			out = append(out, c)
			continue
		}
		state, err := look(folder, s.Name)
		if err != nil {
			return out, err
		}
		switch {
		case state.reason != "":
			c.Action, c.Reason = Skip, state.reason
		case state.sum == sum([]byte(text)):
			continue
		case state.sum == "":
			c.Action = Add
		default:
			c.Action = Update
		}
		if write && c.Action != Skip {
			if err := put(filepath.Join(folder, s.Name), text); err != nil {
				return out, err
			}
		}
		out = append(out, c)
	}

	entries, err := os.ReadDir(folder)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return out, err
	}
	for _, e := range entries {
		if want[e.Name()] || !e.IsDir() || !skillName.MatchString(e.Name()) {
			continue
		}
		state, err := look(folder, e.Name())
		if err != nil {
			return out, err
		}
		if !state.marked {
			continue
		}
		c := Change{Folder: folder, Name: e.Name(), Action: Remove}
		if state.reason != "" {
			c.Action, c.Reason = Skip, "no longer in Orbit, but "+state.reason
		} else if write {
			dir := filepath.Join(folder, e.Name())
			if err := errors.Join(os.Remove(filepath.Join(dir, skillFile)), os.Remove(filepath.Join(dir, marker))); err != nil {
				return out, err
			}
			_ = os.Remove(dir) // stays when the owner keeps other files there
		}
		out = append(out, c)
	}
	slices.SortFunc(out, func(a, b Change) int { return strings.Compare(a.Name, b.Name) })
	return out, nil
}

type onDisk struct {
	marked bool
	sum    string // of the file that is there and was written by a sync
	reason string // why a sync has to leave it alone
}

func look(folder, name string) (onDisk, error) {
	dir := filepath.Join(folder, name)
	info, err := os.Lstat(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return onDisk{}, nil
	}
	if err != nil {
		return onDisk{}, err
	}
	if !info.IsDir() {
		return onDisk{reason: "your own skill with this name is here"}, nil
	}
	mark, err := regular(filepath.Join(dir, marker))
	if err != nil {
		return onDisk{}, err
	}
	if mark == nil {
		return onDisk{reason: "your own skill with this name is here"}, nil
	}
	text, err := regular(filepath.Join(dir, skillFile))
	if err != nil {
		return onDisk{}, err
	}
	if text == nil || sum(text) != strings.TrimSpace(string(mark)) {
		return onDisk{marked: true, reason: "it was changed on this computer"}, nil
	}
	return onDisk{marked: true, sum: sum(text)}, nil
}

// regular reads a file, or gives nil when there is none. It does not follow a link.
func regular(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) || (err == nil && !info.Mode().IsRegular()) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return os.ReadFile(path)
}

func put(dir, text string) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	for name, data := range map[string]string{skillFile: text, marker: sum([]byte(text)) + "\n"} {
		// A new file that takes the place of the old one is never half written.
		tmp := filepath.Join(dir, name+".new")
		if err := os.WriteFile(tmp, []byte(data), 0o644); err != nil {
			return err
		}
		if err := os.Rename(tmp, filepath.Join(dir, name)); err != nil {
			return err
		}
	}
	return nil
}
