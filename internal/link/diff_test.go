//go:build unix

package link

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A generated file that sorts first and is larger than the whole limit used to push the edited
// source file out of the diff.
func TestDiffListsEveryFile(t *testing.T) {
	dir := repo(t)
	s := trees{dir: t.TempDir(), git: git{}}
	ctx := context.Background()
	w := Workspace{ID: "w", Path: dir}
	tr, _, err := s.open(ctx, w, card, "")
	if err != nil {
		t.Fatal(err)
	}
	big := strings.Repeat("generated line of a build info file\n", 20000)
	_ = os.WriteFile(filepath.Join(tr.Dir, "app", "aaa.tsbuildinfo"), []byte(big), 0o600)
	_ = os.WriteFile(filepath.Join(tr.Dir, "app", "main.txt"), []byte("two\n"), 0o600)
	diff, err := s.diff(ctx, tr)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"diff --git a/app/aaa.tsbuildinfo", diffOmitted + "20000 0", "diff --git a/app/main.txt", "\n+two\n"} {
		if !strings.Contains(diff, want) {
			t.Errorf("the diff lacks %q", want)
		}
	}
	if len(diff) > maxDiff || strings.Contains(diff, diffCut) {
		t.Error("every file is listed, so the list is not cut")
	}

	// Office folders: the veil keeps what is missing said, and no line of code.
	v := &veil{}
	bare := v.bare(diff + diffCut)
	for _, want := range []string{diffOmitted + "20000 0", diffCut, "diff --git a/app/main.txt"} {
		if !strings.Contains(bare, want) {
			t.Errorf("the veil lost %q", want)
		}
	}
	if strings.Contains(bare, "two") || strings.Contains(bare, "generated line") {
		t.Error("the veil passed code")
	}

	// Keeping one file leaves the other under a ref, not nowhere.
	if _, _, err := s.keep(ctx, "w", card, "keep", []string{"app/main.txt"}); err != nil {
		t.Fatal(err)
	}
	ref := out(t, dir, "for-each-ref", "--format=%(refname)", "refs/orbit/left/"+card)
	if ref == "" || !strings.Contains(out(t, dir, "ls-tree", "-r", "--name-only", ref), "app/aaa.tsbuildinfo") {
		t.Error("the file that was left out is gone")
	}
}

func TestLinePieces(t *testing.T) {
	text := strings.Repeat("abcdef\n", 10) + strings.Repeat("x", 50)
	got := linePieces(text, 16)
	if strings.Join(got, "") != text {
		t.Fatal("pieces do not add up")
	}
	for _, p := range got {
		if len(p) > 16 {
			t.Fatalf("piece of %d", len(p))
		}
	}
}
