package link

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

// LocalSkill is a skill on this computer. Source is its GitHub repository when `npx skills`
// installed it, and says so.
type LocalSkill struct{ Name, Dir, Source string }

// Parcel is a whole skill on its way to Orbit, where it waits until the owner has read it.
type Parcel struct {
	Name, Text, Source string
	Files              []SkillFile
	LeftOut            []string
}

// Most skills are smaller than this. A larger one is often a whole repository, which nobody
// reads to the end, so the owner has to say that it should go.
const (
	usualFiles  = 60
	usualFile   = 100_000
	usualFolder = 400_000
)

// ErrLarge says that a skill needs the owner's word before it is sent.
var ErrLarge = errors.New("add --force to send it anyway")

// Mark is the checksum of the whole skill. Orbit makes the same one in worker/src/skill-imports.ts.
func (p Parcel) Mark() string {
	all := append([]SkillFile{{Path: skillFile, Hash: sum([]byte(p.Text))}}, p.Files...)
	slices.SortFunc(all, func(a, b SkillFile) int { return strings.Compare(a.Path, b.Path) })
	var out strings.Builder
	for _, f := range all {
		out.WriteString(f.Hash + "  " + f.Path + "\n")
	}
	return sum([]byte(out.String()))
}

// Post sends one document to Orbit and reads the answer.
type Post func(kind string, v, into any) error

// Send offers the skill with the checksums of its files, then sends only the texts that Orbit
// does not have yet. It returns "waiting", or "same" when the library holds exactly this.
func (p Parcel) Send(post Post) (string, error) {
	type file struct {
		Path string `json:"path"`
		Hash string `json:"hash"`
	}
	files, texts := []file{}, map[string]string{}
	for _, f := range p.Files {
		files = append(files, file{f.Path, f.Hash})
		texts[f.Hash] = f.Text
	}
	offer := map[string]any{"name": p.Name, "text": p.Text, "source": p.Source, "files": files, "left_out": append([]string{}, p.LeftOut...)}
	for range 2 {
		var got struct {
			State string   `json:"state"`
			Need  []string `json:"need"`
		}
		if err := post("skills", offer, &got); err != nil {
			return "", err
		}
		if got.State != "send" {
			return got.State, nil
		}
		var part []string
		size := 0
		flush := func() error {
			if len(part) == 0 {
				return nil
			}
			err := post("skill-texts", map[string]any{"texts": part}, &struct{}{})
			part, size = nil, 0
			return err
		}
		for _, h := range got.Need {
			t, ok := texts[h]
			if !ok {
				return "", errors.New("Orbit asked for a file that is not part of the skill")
			}
			if size+len(t) > 1_000_000 || len(part) == 500 {
				if err := flush(); err != nil {
					return "", err
				}
			}
			part, size = append(part, t), size+len(t)
		}
		if err := flush(); err != nil {
			return "", err
		}
	}
	return "", errors.New("Orbit did not keep the files")
}

var (
	githubRepo = regexp.MustCompile(`^[\w-]+/[\w.-]+$`)
	// The same keys as SECRET in web/src/skill.ts, so that they do not even leave this computer.
	secretText = regexp.MustCompile(`-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(sk-[\w-]{20,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|glpat-[\w-]{16,}|AKIA[0-9A-Z]{16}|xox[abprs]-[\w-]{20,}|AIza[\w-]{30,}|tskey-[\w-]{16,}|\d{8,10}:[\w-]{35})`)
	secretFile = regexp.MustCompile(`(?i)^\.env|\.(env|pem|key|p12|pfx|keystore)$|^id_(rsa|dsa|ecdsa|ed25519)|^(credentials?|secrets?)(\.|$)`)
)

// lockFile is where `npx skills` notes what it installed for all projects.
func lockFile(home string) string {
	if d := os.Getenv("XDG_STATE_HOME"); d != "" {
		return filepath.Join(d, "skills", ".skill-lock.json")
	}
	return filepath.Join(home, ".agents", ".skill-lock.json")
}

// LocalSkills finds the skills that the agents here use, without those that came from Orbit.
// `npx skills` keeps one folder and links to it, so a folder may be a link; a file may not.
func LocalSkills(home string) ([]LocalSkill, error) {
	var lock struct {
		Skills map[string]struct {
			Source string `json:"source"`
			Type   string `json:"sourceType"`
		} `json:"skills"`
	}
	b, err := os.ReadFile(lockFile(home))
	if err == nil {
		err = json.Unmarshal(b, &lock)
	}
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("the list of npx skills: %w", err)
	}
	found := map[string]LocalSkill{}
	for _, folder := range []string{".agents/skills", ".claude/skills", ".gemini/config/skills"} {
		dir := filepath.Join(home, filepath.FromSlash(folder))
		entries, err := os.ReadDir(dir)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return nil, err
		}
		for _, e := range entries {
			if _, ok := found[e.Name()]; ok || !skillName.MatchString(e.Name()) {
				continue
			}
			real, err := filepath.EvalSymlinks(filepath.Join(dir, e.Name()))
			if err != nil {
				continue // a link to nothing
			}
			if info, err := os.Lstat(filepath.Join(real, skillFile)); err != nil || !info.Mode().IsRegular() {
				continue
			}
			if _, err := os.Lstat(filepath.Join(real, marker)); err == nil {
				continue
			}
			s := LocalSkill{Name: e.Name(), Dir: real}
			if l := lock.Skills[e.Name()]; l.Type == "github" && githubRepo.MatchString(l.Source) {
				s.Source = l.Source
			}
			found[e.Name()] = s
		}
	}
	return slices.SortedFunc(maps.Values(found), func(a, b LocalSkill) int { return cmp.Compare(a.Name, b.Name) }), nil
}

// Pack reads a skill. A file that can not be reviewed as text stays here and is named. A key or
// a word from the office stops the whole skill. Without force it takes only the usual size.
func (s LocalSkill) Pack(force bool) (Parcel, error) {
	p := Parcel{Name: s.Name, Source: s.Source, Files: []SkillFile{}, LeftOut: []string{}}
	if office.MatchString(s.Dir) || office.MatchString(s.Source) {
		return p, errors.New("it belongs to the office")
	}
	root, err := os.OpenRoot(s.Dir)
	if err != nil {
		return p, err
	}
	defer root.Close()
	size := 0
	err = fs.WalkDir(root.FS(), ".", func(path string, e fs.DirEntry, err error) error {
		if err != nil || path == "." {
			return err
		}
		if e.IsDir() {
			if n := e.Name(); strings.HasPrefix(n, ".") || n == "node_modules" || n == "__pycache__" {
				p.LeftOut = append(p.LeftOut, path+"/")
				return fs.SkipDir
			}
			return nil
		}
		if e.Name() == ".DS_Store" {
			return nil
		}
		main := path == skillFile
		if !main && (!e.Type().IsRegular() || secretFile.MatchString(e.Name()) || !safePath(path)) {
			p.LeftOut = append(p.LeftOut, path)
			return nil
		}
		info, err := e.Info()
		if err != nil {
			return err
		}
		if info.Size() > skillMaxFile || (info.Size() > usualFile && !force) {
			if main {
				return errors.New("its SKILL.md is too long")
			}
			p.LeftOut = append(p.LeftOut, path)
			return nil
		}
		b, err := root.ReadFile(filepath.FromSlash(path))
		if err != nil {
			return err
		}
		if !utf8.Valid(b) || slices.Contains(b, 0) {
			if main {
				return errors.New("its SKILL.md is not text")
			}
			p.LeftOut = append(p.LeftOut, path)
			return nil
		}
		if secretText.Match(b) {
			return fmt.Errorf("%s holds what looks like a key", path)
		}
		if office.Match(b) || office.MatchString(path) {
			return fmt.Errorf("%s names the office", path)
		}
		if size += len(b); size > skillMaxFolder {
			return fmt.Errorf("it is too large, the limit is %d MB of text", skillMaxFolder/1_000_000)
		}
		if main {
			p.Text = string(b)
		} else {
			p.Files = append(p.Files, SkillFile{Path: path, Hash: sum(b), Text: string(b)})
		}
		return nil
	})
	if err == nil && p.Text == "" {
		err = errors.New("its SKILL.md is empty")
	}
	if err == nil && len(p.Files) > skillMaxFiles {
		err = fmt.Errorf("it has %d files, the limit is %d", len(p.Files), skillMaxFiles)
	}
	if err == nil && !force && (len(p.Files) > usualFiles || size > usualFolder) {
		err = fmt.Errorf("it is large, with %d files and %.1f MB of text: %w", len(p.Files)+1, float64(size)/1e6, ErrLarge)
	}
	if len(p.LeftOut) > 200 {
		p.LeftOut = append(p.LeftOut[:199], "...")
	}
	return p, err
}
