package link

import (
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"testing"
)

func TestFindRepos(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	repo := func(path, config string) string {
		dir := filepath.Join(home, filepath.FromSlash(path))
		if err := os.MkdirAll(filepath.Join(dir, ".git"), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, ".git", "config"), []byte(config), 0o600); err != nil {
			t.Fatal(err)
		}
		return dir
	}
	orbit := repo("code/orbit", "")
	nested := repo("code/group/tool", "")
	repo("code/orbit/inner", "")                                    // inside a checkout
	repo("code/node_modules/pkg", "")                               // a package of others
	repo("code/.hidden/x", "")                                      // hidden
	repo("code/a/b/c/deep", "")                                     // too deep
	repo("code/payroll", "url = https://dev.fast-8.com:9874/x.git") // office by its remote
	repo("code/gadjian-web", "")                                    // office by its name

	got, err := findRepos("~/code")
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{nested, orbit}; !slices.Equal(got.Paths, want) || got.Hidden != 2 || got.More {
		t.Fatalf("got %+v, want %v and 2 hidden", got, want)
	}

	outside := t.TempDir()
	bad := []string{outside, "~/nothing", "code", "~/../", ""}
	if runtime.GOOS != "windows" {
		if err := os.Symlink(outside, filepath.Join(home, "out")); err != nil {
			t.Fatal(err)
		}
		bad = append(bad, "~/out")
	}
	for _, root := range bad {
		if _, err := findRepos(root); err == nil {
			t.Errorf("%q was searched", root)
		}
	}
}
