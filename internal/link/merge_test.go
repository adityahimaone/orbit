//go:build unix

package link

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func errCode(err error) string {
	e := &Error{}
	errors.As(err, &e)
	return e.Code
}

func TestMergeAndApply(t *testing.T) {
	fakeClaude(t, `echo two >> main.txt; printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"result":"ok"}'`)
	dir := repo(t)
	file := filepath.Join(dir, "app", "main.txt")
	w := Workspace{ID: "app", Path: filepath.Join(dir, "app"), Harness: []string{"claude"}}
	r, _ := runner(t, Runs{Workspaces: []Workspace{w}})
	s := spec("r_aaaaaaaaaaa")
	s.Card = card
	r.Start(s)
	until(t, r, s.ID)
	ctx := context.Background()
	do := func(action string) (map[string]any, error) {
		return r.Review(ctx, "app", card, Verdict{Action: action})
	}
	if _, err := do("approve"); err != nil {
		t.Fatal(err)
	}
	if _, err := do("merge"); errCode(err) != "merge_off" {
		t.Fatal("merge must be off by default:", err)
	}
	r.cfg.Workspaces[0].Merge = true

	// The owner's own edit is never written over.
	_ = os.WriteFile(file, []byte("mine\n"), 0o600)
	for action, want := range map[string]string{"merge": "merge_dirty", "apply": "apply_conflict"} {
		if _, err := do(action); errCode(err) != want {
			t.Fatal(action, err)
		}
	}
	if b, _ := os.ReadFile(file); string(b) != "mine\n" {
		t.Fatal("the file was touched")
	}
	out(t, dir, "checkout", "--", ".")

	// A check that fails leaves the folder as it was.
	r.cfg.Workspaces[0].Checks = []string{"false"}
	head := out(t, dir, "rev-parse", "HEAD")
	if _, err := do("merge"); errCode(err) != "merge_checks" || out(t, dir, "rev-parse", "HEAD") != head {
		t.Fatal(err)
	}
	r.cfg.Workspaces[0].Checks = []string{"grep -q two main.txt"}

	if res, err := do("apply"); err != nil || res["applied"] != true {
		t.Fatal(res, err)
	}
	if b, _ := os.ReadFile(file); string(b) != "one\ntwo\n" || out(t, dir, "rev-parse", "HEAD") != head {
		t.Fatal("applied wrong:", string(b))
	}
	out(t, dir, "checkout", "--", ".")

	if res, err := do("merge"); err != nil || res["merged"] != true {
		t.Fatal(res, err)
	}
	if b, _ := os.ReadFile(file); string(b) != "one\ntwo\n" || out(t, dir, "rev-parse", "HEAD") == head {
		t.Fatal("not merged:", string(b))
	}
	// Again is nothing new.
	if res, err := do("merge"); err != nil || res["merged"] != true {
		t.Fatal(res, err)
	}
}
