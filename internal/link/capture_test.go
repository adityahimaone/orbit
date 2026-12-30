//go:build unix

package link

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The changes are read from git, not from what a harness says, so every harness has to give the
// same list: here each one is a script that changes files and says nothing Orbit understands.
func TestChangesOfEveryHarness(t *testing.T) {
	const edits = `cat >/dev/null
echo two >> main.txt
echo new > new.txt
rm gone.txt
mv moved.txt renamed.txt
printf '\000\001\002' > picture.bin
`
	// A harness that commits its own work must still have it listed.
	const commits = edits + `git add -A && git -c user.name=h -c user.email=h@example.com commit -qm mine
`
	for _, harness := range harnesses {
		for name, script := range map[string]string{"edits": edits, "commits": commits, "nothing": "cat >/dev/null\n"} {
			t.Run(harness+"/"+name, func(t *testing.T) {
				dir := repo(t)
				for _, f := range []string{"gone.txt", "moved.txt"} {
					_ = os.WriteFile(filepath.Join(dir, "app", f), []byte(f+"\n"), 0o600)
				}
				out(t, dir, "add", "-A")
				out(t, dir, "commit", "-qm", "files")
				bin := t.TempDir()
				_ = os.WriteFile(filepath.Join(bin, harness), []byte("#!/bin/sh\n"+script), 0o700)
				t.Setenv("PATH", bin+":/usr/bin:/bin")
				r, _ := runner(t, Runs{Workspaces: []Workspace{{ID: "app", Path: filepath.Join(dir, "app"), Harness: []string{harness}}}})
				s := spec("r_aaaaaaaaaaa")
				s.Card, s.Harness = card, harness
				r.Start(s)
				diff := diffOf(until(t, r, s.ID))
				if name == "nothing" {
					if diff != "" {
						t.Fatalf("changes of nothing: %q", diff)
					}
					return
				}
				for _, f := range []string{"main.txt", "new.txt", "gone.txt", "moved.txt", "renamed.txt", "picture.bin"} {
					if !strings.Contains(diff, "diff --git a/app/"+f+" b/app/"+f+"\n") {
						t.Errorf("%s is not listed", f)
					}
				}
				if b, _ := os.ReadFile(filepath.Join(dir, "app", "main.txt")); string(b) != "one\n" {
					t.Error("the checkout of the owner was touched")
				}
			})
		}
	}
}
