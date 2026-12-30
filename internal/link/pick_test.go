//go:build unix

package link

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestKeepOneHunk(t *testing.T) {
	dir := repo(t)
	var lines []string
	for i := 1; i <= 40; i++ {
		lines = append(lines, fmt.Sprintf("line %d", i))
	}
	_ = os.WriteFile(filepath.Join(dir, "app", "long.txt"), []byte(strings.Join(lines, "\n")+"\n"), 0o600)
	out(t, dir, "add", "-A")
	out(t, dir, "commit", "-m", "long")

	s := trees{dir: t.TempDir(), git: git{}}
	ctx := context.Background()
	tr, _, err := s.open(ctx, Workspace{ID: "w", Path: dir}, card, "")
	if err != nil {
		t.Fatal(err)
	}
	lines[1], lines[37] = "first change", "second change"
	lines = append(lines[:2], append([]string{"added near the top"}, lines[2:]...)...)
	_ = os.WriteFile(filepath.Join(tr.Dir, "app", "long.txt"), []byte(strings.Join(lines, "\n")+"\n"), 0o600)
	diff, err := s.diff(ctx, tr)
	if err != nil {
		t.Fatal(err)
	}
	ranges := regexp.MustCompile(`(?m)^@@ (-\S+ \+\S+) @@`).FindAllStringSubmatch(diff, -1)
	if len(ranges) != 2 {
		t.Fatalf("want two hunks, got %d:\n%s", len(ranges), diff)
	}

	// Ranges that are not in the diff keep nothing.
	if _, _, err := s.keep(ctx, "w", card, "keep", nil, Pick{Path: "app/long.txt", Keep: []string{"-9,9 +9,9"}}); !errors.Is(err, errMoved) {
		t.Fatalf("want errMoved, got %v", err)
	}
	// Only the second hunk, whose line numbers moved because of the first.
	branch, commit, err := s.keep(ctx, "w", card, "keep", nil, Pick{Path: "app/long.txt", Keep: []string{ranges[1][1]}})
	if err != nil {
		t.Fatal(err)
	}
	got := out(t, dir, "show", commit+":app/long.txt")
	if !strings.Contains(got, "second change") || strings.Contains(got, "first change") || strings.Contains(got, "added near the top") {
		t.Errorf("wrong lines on %s:\n%s", branch, got)
	}
	ref := out(t, dir, "for-each-ref", "--format=%(refname)", "refs/orbit/left/"+card)
	if ref == "" {
		t.Fatal("what was left out has to stay under a ref")
	}
}
