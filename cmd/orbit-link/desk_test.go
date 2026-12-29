package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/adityahimaone/orbit/internal/link"
)

type kept map[string]string

func (k kept) Get(n string) (string, bool, error) { v, ok := k[n]; return v, ok, nil }
func (k kept) Set(n, v string) error              { k[n] = v; return nil }

func TestEnterChecksEverythingBeforeItSaves(t *testing.T) {
	want := func(err error, c string) {
		t.Helper()
		if (err == nil) != (c == "") || (err != nil && err.(*link.Error).Code != c) {
			t.Fatalf("%v, want %q", err, c)
		}
	}
	k := kept{}
	want(enter(k, deskArgs{URL: "https://orbit.example.com", ID: "a"}), "missing_value")
	for _, u := range []string{"http://orbit.example.com", "https://", "https://a:b@orbit.example.com"} {
		want(enter(k, deskArgs{URL: u, ID: "a", Secret: "b"}), "bad_address")
	}
	want(enter(k, deskArgs{URL: "https://orbit.example.com", ID: "a", Secret: "b\nadd-generic-password"}), "bad_value")
	if len(k) != 0 {
		t.Fatal(k)
	}
	want(enter(k, deskArgs{URL: " orbit.example.com/today ", ID: "a", Secret: "b"}), "")
	if k[link.OrbitURL] != "https://orbit.example.com" {
		t.Fatal(k)
	}
	// What is left empty stays.
	want(enter(k, deskArgs{ID: "c"}), "")
	if k[link.AccessID] != "c" || k[link.AccessSecret] != "b" {
		t.Fatal(k)
	}
}

func TestDeskOnceSaysNoSecret(t *testing.T) {
	ask := func(line string) map[string]any {
		t.Helper()
		var out bytes.Buffer
		if err := deskOnce(link.Places{Key: filepath.Join(t.TempDir(), "key")}, strings.NewReader(line+"\n"), &out); err != nil {
			t.Fatal(err)
		}
		var m map[string]any
		if err := json.Unmarshal(out.Bytes(), &m); err != nil {
			t.Fatal(err)
		}
		return m
	}
	if m := ask(`{"op":"version"}`); m["result"].(map[string]any)["version"] != link.Version {
		t.Fatal(m)
	}
	if !link.Desktop {
		if m := ask(`{"op":"install"}`); m["code"] != "not_here" {
			t.Fatal(m)
		}
		t.Setenv("ORBIT_LINK_DESK", "x")
		if m := ask(`{"op":"about"}`); m["result"].(map[string]any)["key"] != "" {
			t.Fatal(m)
		}
		if m := ask(`{"op":"nothing"}`); m["code"] != "bad_request" {
			t.Fatal(m)
		}
	}
	if deskOnce(link.Places{}, strings.NewReader("hello\n"), &bytes.Buffer{}) == nil {
		t.Fatal("read something that is no request")
	}
}

func TestCopyToKeepsTheOldOne(t *testing.T) {
	dir := t.TempDir()
	from, to := filepath.Join(dir, "new"), filepath.Join(dir, "bin", "orbit-link")
	write := func(f, s string) {
		if err := os.WriteFile(f, []byte(s), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	read := func() string { b, _ := os.ReadFile(to); return string(b) }
	write(from, "2")
	if _, err := copyTo(from, to); err != nil || read() != "2" {
		t.Fatal(err, read())
	}
	write(from, "3")
	undo, err := copyTo(from, to)
	if err != nil || read() != "3" {
		t.Fatal(err, read())
	}
	undo()
	if read() != "2" {
		t.Fatal(read())
	}
	if _, err := copyTo(to, to); err != nil || read() != "2" {
		t.Fatal(err, read())
	}
}

func TestSpareTakesANameThatIsFree(t *testing.T) {
	to := filepath.Join(t.TempDir(), "orbit-link")
	// A folder with something in it can not be removed, like a program that runs on Windows.
	if err := os.MkdirAll(filepath.Join(to+".old", "x"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(to+".old1", nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if got := spare(to); got != to+".old1" {
		t.Fatal(got)
	}
}
