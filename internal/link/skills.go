package link

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
)

// Skill is one entry of the library in Orbit.
type Skill struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Body        string `json:"body"`
	// Files are the others in the folder of the skill. The library gives only their checksums.
	Files []SkillFile `json:"files,omitempty"`
}

// SkillFile is one file next to SKILL.md, with the path that it has inside the folder.
type SkillFile struct {
	Path string `json:"path"`
	Hash string `json:"hash,omitempty"`
	Text string `json:"text"`
}

// Change is what a sync does, or would do, with one skill in one folder.
type Change struct{ Folder, Name, Action, Reason string }

const (
	Add    = "add"
	Update = "update"
	Remove = "remove"
	Skip   = "skip"
	// marker holds the checksums of the files that a sync wrote, so that it never touches another
	// one: first SKILL.md alone, then a line with checksum and path for each other file.
	marker    = ".orbit"
	skillFile = "SKILL.md"
	maxSkill  = 256 * 1024
	// The same limits as in Orbit, in web/src/skill.ts.
	skillMaxFiles  = 2000
	skillMaxFile   = 1_500_000
	skillMaxFolder = 16_000_000
)

var skillName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)

var (
	pathPart = regexp.MustCompile(`^[A-Za-z0-9_@+()\[\]-][A-Za-z0-9_@+()\[\]. -]*$`)
	reserved = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com\d|lpt\d)(\.|$)|^skill\.md(\.new)?$|[. ]$`)
)

// safePath follows filePath in web/src/skill.ts: no way out of the folder, no hidden file, no
// name that Windows keeps for itself, and no second SKILL.md that an agent would load by itself.
func safePath(p string) bool {
	parts := strings.Split(p, "/")
	return len(p) <= 200 && len(parts) <= 6 && !slices.ContainsFunc(parts, func(x string) bool { return !pathPart.MatchString(x) || reserved.MatchString(x) })
}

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

// mark is what the marker says when exactly this is on disk.
func (s Skill) mark(text string) (string, error) {
	files := slices.SortedFunc(slices.Values(s.Files), func(a, b SkillFile) int { return strings.Compare(a.Path, b.Path) })
	if len(files) > skillMaxFiles {
		return "", errors.New("it has too many files")
	}
	out := sum([]byte(text)) + "\n"
	for _, f := range files {
		if !safePath(f.Path) || !hash.MatchString(f.Hash) {
			return "", errors.New("it has a file with a name that is not allowed")
		}
		out += f.Hash + "  " + f.Path + "\n"
	}
	return out, nil
}

var hash = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Fetch reads the other files of one skill from Orbit.
type Fetch func(name string) ([]SkillFile, error)

// SyncSkills makes folder hold these skills. It leaves every skill alone that it did not write
// itself, or that was changed here since. Without write it only says what it would do.
func SyncSkills(folder string, skills []Skill, write bool, fetch Fetch) ([]Change, error) {
	var out []Change
	want := map[string]bool{}
	for _, s := range skills {
		want[s.Name] = true
		c := Change{Folder: folder, Name: s.Name}
		text, err := s.text()
		var mark string
		if err == nil {
			mark, err = s.mark(text)
		}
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
		case state.mark == mark:
			continue
		case state.mark == "":
			c.Action = Add
		default:
			c.Action = Update
		}
		if len(s.Files) > 0 && c.Action != Skip {
			c.Reason = fmt.Sprintf("with %d more files", len(s.Files))
		}
		if write && c.Action != Skip {
			files := map[string]string{}
			if len(s.Files) > 0 {
				got, err := fetch(s.Name)
				if err != nil {
					return out, err
				}
				for _, f := range got {
					files[f.Path] = f.Text
				}
			}
			for _, f := range s.Files {
				if t, ok := files[f.Path]; !ok || sum([]byte(t)) != f.Hash {
					return out, fmt.Errorf("the files of %s changed in Orbit meanwhile, run this again", s.Name)
				}
			}
			if mine, err := put(folder, s, text, mark, state, files); err != nil {
				return out, err
			} else if mine != "" {
				c.Action, c.Reason = Skip, "your own file "+mine+" is here"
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
			if err := removeSkill(filepath.Join(folder, e.Name()), state.files); err != nil {
				return out, err
			}
		}
		out = append(out, c)
	}
	slices.SortFunc(out, func(a, b Change) int { return strings.Compare(a.Name, b.Name) })
	return out, nil
}

type onDisk struct {
	marked bool
	mark   string   // of the files that are there and were written by a sync
	files  []string // the others next to SKILL.md
	reason string   // why a sync has to leave it alone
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
	own := onDisk{reason: "your own skill with this name is here"}
	if !info.IsDir() {
		return own, nil
	}
	// A root, so that no link inside the folder leads somewhere else.
	root, err := os.OpenRoot(dir)
	if err != nil {
		return onDisk{}, err
	}
	defer root.Close()
	mark, err := regular(root, marker)
	if err != nil {
		return onDisk{}, err
	}
	if mark == nil {
		return own, nil
	}
	changed := onDisk{marked: true, reason: "it was changed on this computer"}
	first, rest, _ := strings.Cut(strings.TrimSpace(string(mark))+"\n", "\n")
	out := onDisk{marked: true, mark: first + "\n" + rest}
	for line := range strings.Lines(first + "  " + skillFile + "\n" + rest) {
		want, path, ok := strings.Cut(strings.TrimSuffix(line, "\n"), "  ")
		if !ok || (path != skillFile && !safePath(path)) {
			return changed, nil
		}
		text, err := regular(root, filepath.FromSlash(path))
		if err != nil {
			return onDisk{}, err
		}
		if text == nil || sum(text) != want {
			return changed, nil
		}
		if path != skillFile {
			out.files = append(out.files, path)
		}
	}
	return out, nil
}

// regular reads a file, or gives nil when there is none. It does not follow a link.
func regular(root *os.Root, path string) ([]byte, error) {
	info, err := root.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) || errors.Is(err, syscall.ENOTDIR) || (err == nil && !info.Mode().IsRegular()) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return root.ReadFile(path)
}

// put writes a skill. It names a file of the owner that is in the way, and then changes nothing.
func put(folder string, s Skill, text, mark string, old onDisk, files map[string]string) (string, error) {
	dir := filepath.Join(folder, s.Name)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return "", err
	}
	defer root.Close()
	write := func(path, data string) error {
		path = filepath.FromSlash(path)
		if err := root.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return err
		}
		// A new file that takes the place of the old one is never half written.
		if err := root.WriteFile(path+".new", []byte(data), 0o644); err != nil {
			return err
		}
		return root.Rename(path+".new", path)
	}
	for _, f := range s.Files {
		if _, err := root.Lstat(filepath.FromSlash(f.Path)); err == nil && !slices.Contains(old.files, f.Path) {
			return f.Path, nil
		}
	}
	keep := map[string]bool{}
	for _, f := range s.Files {
		keep[f.Path] = true
		if err := write(f.Path, files[f.Path]); err != nil {
			return "", err
		}
	}
	gone := slices.DeleteFunc(slices.Clone(old.files), func(p string) bool { return keep[p] })
	if err := removeFiles(root, gone); err != nil {
		return "", err
	}
	if err := write(skillFile, text); err != nil {
		return "", err
	}
	return "", write(marker, mark)
}

// removeFiles also removes the folders that are empty after it.
func removeFiles(root *os.Root, files []string) error {
	for _, f := range files {
		if err := root.Remove(filepath.FromSlash(f)); err != nil {
			return err
		}
		for d := path.Dir(f); d != "."; d = path.Dir(d) {
			if root.Remove(filepath.FromSlash(d)) != nil {
				break
			}
		}
	}
	return nil
}

func removeSkill(dir string, files []string) error {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	if err := errors.Join(removeFiles(root, files), root.Remove(skillFile), root.Remove(marker)); err != nil {
		return err
	}
	root.Close()
	_ = os.Remove(dir) // stays when the owner keeps other files there
	return nil
}
