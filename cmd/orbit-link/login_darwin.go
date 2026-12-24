package main

import (
	"bytes"
	"encoding/xml"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"

	"github.com/adityahimaone/orbit/internal/link"
)

const label = "space.adityahimaone.orbit-link"

func agentFile() (string, error) {
	home, err := os.UserHomeDir()
	return filepath.Join(home, "Library", "LaunchAgents", label+".plist"), err
}

func domain() string { return fmt.Sprintf("gui/%d", os.Getuid()) }

func text(s string) string {
	var b bytes.Buffer
	_ = xml.EscapeText(&b, []byte(s))
	return b.String()
}

// install starts the program now and at every login. It keeps the PATH of this terminal,
// because programs started by macOS do not find npx or uvx otherwise.
func install(bin string, p link.Places) error {
	file, err := agentFile()
	if err != nil {
		return err
	}
	plist := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>%s</string>
<key>ProgramArguments</key><array><string>%s</string></array>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>%s</string></dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>30</integer>
<key>StandardOutPath</key><string>%s</string>
<key>StandardErrorPath</key><string>%s</string>
</dict></plist>
`, label, text(bin), text(os.Getenv("PATH")), text(p.Log), text(p.Log))
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(file, []byte(plist), 0o600); err != nil {
		return err
	}
	_ = exec.Command("/bin/launchctl", "bootout", domain()+"/"+label).Run() // an older version
	if out, err := exec.Command("/bin/launchctl", "bootstrap", domain(), file).CombinedOutput(); err != nil {
		return fmt.Errorf("launchctl: %w: %s", err, bytes.TrimSpace(out))
	}
	return nil
}

func uninstall(link.Places) error {
	file, err := agentFile()
	if err != nil {
		return err
	}
	_ = exec.Command("/bin/launchctl", "bootout", domain()+"/"+label).Run()
	if err := os.Remove(file); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

func background(string, link.Places) error { return errServer }

// quiet runs read without showing what is typed.
func quiet(read func() (string, error)) (string, error) {
	stty := func(arg string) error {
		c := exec.Command("/bin/stty", arg)
		c.Stdin = os.Stdin
		return c.Run()
	}
	if stty("-echo") == nil {
		defer func() { _ = stty("echo"); fmt.Println() }()
	}
	return read()
}
