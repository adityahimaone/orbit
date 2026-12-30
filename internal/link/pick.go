package link

// Keeping some of the changes of a file: the owner picks hunks, and the others go back to what
// they were. A hunk is named by its line ranges alone, so that no code has to travel to say it.

import (
	"context"
	"errors"
	"os"
	"regexp"
	"slices"
	"strings"
)

// Pick is one file of which only some hunks are kept.
type Pick struct {
	Path string   `json:"path"`
	Keep []string `json:"keep"` // ranges as the diff says them, such as "-1,4 +1,5"
}

var hunkRe = regexp.MustCompile(`^@@ (-\d+(?:,\d+)? \+\d+(?:,\d+)?) @@`)

// The changes are not what the reviewer saw, so nothing of them is kept.
var errMoved = errors.New("the changes are not the ones that were reviewed")

// part gives the patch with only the hunks named. Each name has to be there.
func part(patch string, keep []string) (string, error) {
	var head, out strings.Builder
	found, taking, inHunk := 0, false, false
	for _, line := range strings.SplitAfter(patch, "\n") {
		if m := hunkRe.FindStringSubmatch(line); m != nil {
			inHunk, taking = true, slices.Contains(keep, m[1])
			if taking {
				found++
			}
		}
		switch {
		case !inHunk:
			head.WriteString(line)
		case taking:
			out.WriteString(line)
		}
	}
	if len(keep) == 0 || found != len(keep) {
		return "", errMoved
	}
	return head.String() + out.String(), nil
}

// pick leaves in the index only the named hunks of a file.
func (s trees) pick(ctx context.Context, t tree, p Pick) error {
	// The same words as the diff the reviewer read, so the hunks are the same.
	patch, err := s.git.in(ctx, t, append(slices.Clone(diffArgs), t.Base, "--", ":(literal)"+p.Path)...)
	if err != nil {
		return err
	}
	if len(patch) > maxPatch {
		return errMoved
	}
	kept, err := part(patch, p.Keep)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp("", "orbit-pick-*.patch")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err := f.WriteString(kept); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if _, err := s.git.in(ctx, t, "reset", "-q", t.Base, "--", ":(literal)"+p.Path); err != nil {
		return err
	}
	_, err = s.git.in(ctx, t, "apply", "--cached", "--whitespace=nowarn", f.Name())
	return err
}
