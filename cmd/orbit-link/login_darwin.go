package main

import (
	"bytes"
	"context"
	"encoding/xml"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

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

// installed is the program that starts at login, or "".
func installed() string { return fromPlist("ProgramArguments.0") }

// home is where the desktop app puts the program on a computer that has none.
func home(p link.Places) string { return filepath.Join(filepath.Dir(p.Config), "bin", "orbit-link") }

func fromPlist(key string) string {
	file, err := agentFile()
	if err != nil {
		return ""
	}
	out, err := exec.Command("/usr/bin/plutil", "-extract", key, "raw", "-o", "-", file).Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// findPath is the PATH that programs get. In a terminal it is the one there. The desktop app has
// only that of macOS, so then the one from before stays, or the owner's shell is asked.
func findPath() string {
	if os.Getenv("TERM") != "" {
		return os.Getenv("PATH")
	}
	if old := fromPlist("EnvironmentVariables.PATH"); old != "" {
		return old
	}
	shell := os.Getenv("SHELL")
	if shell == "" {
		shell = "/bin/zsh"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	// What the start files of the shell print comes before the mark.
	const mark = "orbit-path:"
	out, _ := exec.CommandContext(ctx, shell, "-ilc", `printf '\n`+mark+`%s' "$PATH"`).Output()
	if _, path, ok := strings.Cut(string(out), mark); ok && strings.Contains(path, "/usr/bin") && !strings.Contains(path, "\n") {
		return path
	}
	return os.Getenv("PATH")
}

// install starts the program now and at every login. It keeps the PATH, because programs started
// by macOS do not find npx or uvx otherwise.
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
`, label, text(bin), text(findPath()), text(p.Log), text(p.Log))
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(file, []byte(plist), 0o600); err != nil {
		return err
	}
	_ = exec.Command("/bin/launchctl", "bootout", domain()+"/"+label).Run() // an older version
	// Until the older one has ended, macOS refuses.
	for try := 0; ; try++ {
		out, err := exec.Command("/bin/launchctl", "bootstrap", domain(), file).CombinedOutput()
		if err == nil {
			return nil
		}
		if try == 10 {
			return fmt.Errorf("launchctl: %w: %s", err, bytes.TrimSpace(out))
		}
		time.Sleep(500 * time.Millisecond)
	}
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
