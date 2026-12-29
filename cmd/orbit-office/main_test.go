package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/adityahimaone/orbit/internal/office"
)

func TestARefusedPasswordIsNotTriedAgainSoon(t *testing.T) {
	for _, c := range []struct {
		read, sent error
		want       any
	}{{nil, nil, every}, {fmt.Errorf("x: %w", office.ErrAuth), errors.New("x"), afterRefusal}, {nil, errors.New("x"), afterFailure}, {office.ErrAnswer, nil, every}} {
		if got := wait(c.read, c.sent); got != c.want {
			t.Errorf("%v, %v: %v", c.read, c.sent, got)
		}
	}
}

func TestSettingsOthersCanReadAreRefused(t *testing.T) {
	file := filepath.Join(t.TempDir(), "env")
	if err := os.WriteFile(file, []byte("# note\nOFFICE_TEST = yes\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if load(file) == nil {
		t.Fatal("a file that others can read was used")
	}
	t.Setenv("OFFICE_TEST", "")
	if err := os.Chmod(file, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := load(file); err != nil || os.Getenv("OFFICE_TEST") != "yes" {
		t.Fatal(err, os.Getenv("OFFICE_TEST"))
	}
}
