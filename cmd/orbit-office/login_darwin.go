package main

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const label = "space.adityahimaone.orbit-office"

func text(s string) string {
	var b bytes.Buffer
	_ = xml.EscapeText(&b, []byte(s))
	return b.String()
}

func places() (plist, log string, err error) {
	home, err := os.UserHomeDir()
	return filepath.Join(home, "Library", "LaunchAgents", label+".plist"), filepath.Join(home, "Library", "Logs", "orbit-office.log"), err
}

func service() string { return fmt.Sprintf("gui/%d/%s", os.Getuid(), label) }

// install starts this program now and at every login. The file holds paths, no secrets.
func install(env string) error {
	bin, err := os.Executable()
	if err != nil {
		return err
	}
	if strings.Contains(bin, "go-build") {
		return errors.New("go run makes a program that is deleted: build it first, see docs/DEPLOY.md, Office")
	}
	if env, err = filepath.Abs(env); err != nil {
		return err
	}
	file, log, err := places()
	if err != nil {
		return err
	}
	plist := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>%s</string>
<key>ProgramArguments</key><array><string>%s</string><string>-env</string><string>%s</string></array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>60</integer>
<key>ProcessType</key><string>Background</string>
<key>StandardOutPath</key><string>%s</string>
<key>StandardErrorPath</key><string>%s</string>
</dict></plist>
`, label, text(bin), text(env), text(log), text(log))
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(file, []byte(plist), 0o600); err != nil {
		return err
	}
	_ = exec.Command("/bin/launchctl", "bootout", service()).Run() // an older version
	// Until the older one has ended, macOS refuses.
	for try := 0; ; try++ {
		out, err := exec.Command("/bin/launchctl", "bootstrap", filepath.Dir(service()), file).CombinedOutput()
		if err == nil {
			fmt.Println("Running. Log: " + log)
			return nil
		}
		if try == 10 {
			return fmt.Errorf("launchctl: %w: %s", err, bytes.TrimSpace(out))
		}
		time.Sleep(500 * time.Millisecond)
	}
}

func uninstall() error {
	file, _, err := places()
	if err != nil {
		return err
	}
	_ = exec.Command("/bin/launchctl", "bootout", service()).Run()
	if err := os.Remove(file); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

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
