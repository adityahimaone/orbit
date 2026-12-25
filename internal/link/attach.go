package link

// Files of a card are put next to the work for the time of a run, and are not part of it.

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"regexp"
)

// Attachment is one file that Orbit sends along with a task.
type Attachment struct {
	Name string `json:"name"`
	Data string `json:"data"` // base64
}

const (
	attachDir = ".orbit-attachments"
	maxFiles  = 5
	maxAttach = 1 << 20
)

// Plain names only: no folders, nothing hidden.
var fileRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9 ._-]{0,99}$`)

func goodFiles(files []Attachment) bool {
	size := 0
	for _, f := range files {
		if !fileRe.MatchString(f.Name) {
			return false
		}
		size += base64.StdEncoding.DecodedLen(len(f.Data))
	}
	return len(files) <= maxFiles && size <= maxAttach+maxFiles*3
}

func attach(dir string, files []Attachment) ([]string, error) {
	to := filepath.Join(dir, attachDir)
	// A link with this name, made by an earlier run, must not lead the files elsewhere.
	if err := os.RemoveAll(to); err != nil {
		return nil, err
	}
	if err := os.Mkdir(to, 0o700); err != nil {
		return nil, err
	}
	var names []string
	for _, f := range files {
		b, err := base64.StdEncoding.DecodeString(f.Data)
		if err != nil {
			return nil, err
		}
		if err := os.WriteFile(filepath.Join(to, f.Name), b, 0o600); err != nil {
			return nil, err
		}
		names = append(names, "- "+attachDir+"/"+f.Name)
	}
	return names, nil
}
