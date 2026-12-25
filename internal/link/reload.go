package link

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"time"
)

const lookEvery = 2 * time.Second

// Stamp changes when link.json or the owner's file does.
func Stamp(p Places) string {
	s := ""
	for _, f := range []string{p.Config, p.Owner} {
		if st, err := os.Stat(f); err == nil {
			s += fmt.Sprintf("%d %d;", st.ModTime().UnixNano(), st.Size())
		} else {
			s += "-;"
		}
	}
	return s
}

// Changed waits until the files differ from stamp, are valid and idle says that nothing would be
// cut off. It returns false when ctx ends first. A mistake in the file keeps the old one in use.
func Changed(ctx context.Context, p Places, stamp string, idle func() bool) bool {
	t := time.NewTicker(lookEvery)
	defer t.Stop()
	last, bad := stamp, ""
	for {
		select {
		case <-ctx.Done():
			return false
		case <-t.C:
		}
		now := Stamp(p)
		settled := now == last // an editor may still be writing
		last = now
		if now == stamp || !settled || now == bad {
			continue
		}
		if _, err := Read(p.Config); err != nil {
			bad = now
			slog.Error("link.json is not used, the version from before stays", "error", err)
			continue
		}
		if idle() {
			return true
		}
	}
}

// Allow lets Orbit change link.json, signed by the passkeys of o. It returns the file that is
// used from now on: a server moves it out of /etc, where a service can not write.
func Allow(p Places, o Owner) (string, error) {
	if err := o.check(); err != nil {
		return "", err
	}
	if err := writeFile(p.Owner, o); err != nil {
		return "", err
	}
	// Only public keys, and the service may run as another user than the one typing this.
	if err := os.Chmod(p.Owner, 0o644); err != nil {
		return "", err
	}
	if Desktop || p.Config != systemConfig {
		return p.Config, nil
	}
	dir := filepath.Dir(p.Key)
	b, err := os.ReadFile(p.Config)
	if errors.Is(err, fs.ErrNotExist) {
		b, err = []byte("{\n  \"servers\": []\n}\n"), nil
	}
	if err != nil {
		return "", err
	}
	file := filepath.Join(dir, "link.json")
	return file, replace(file, b, dir)
}
