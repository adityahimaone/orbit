package link

import (
	"encoding/hex"
	"errors"
	"fmt"
	"os/exec"
	"strings"
)

const service = "orbit-link"

type keychain struct{}

// Store is the login Keychain. The names are checked with ValidName before they get here.
func Store(Places) Secrets { return keychain{} }

func (keychain) Get(name string) (string, bool, error) {
	out, err := exec.Command("/usr/bin/security", "find-generic-password", "-s", service, "-a", name, "-w").Output()
	var e *exec.ExitError
	if errors.As(err, &e) && e.ExitCode() == 44 { // errSecItemNotFound
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("the Keychain did not give %s: %w", name, err)
	}
	v, err := unwrap(strings.TrimSuffix(string(out), "\n"))
	return v, true, err
}

func (keychain) Set(name, value string) error {
	// Through its input, because arguments are visible to other programs.
	cmd := exec.Command("/usr/bin/security", "-i")
	cmd.Stdin = strings.NewReader(fmt.Sprintf("add-generic-password -U -s %s -a %s -X %s\n", service, name, hex.EncodeToString([]byte(wrap(value)))))
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("the Keychain did not save %s: %w", name, err)
	}
	// The command above also succeeds when a line in it failed.
	if v, _, err := (keychain{}).Get(name); err != nil || v != value {
		return fmt.Errorf("the Keychain did not save %s", name)
	}
	return nil
}
