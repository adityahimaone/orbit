package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"unsafe"

	"github.com/adityahimaone/orbit/internal/link"
)

const runKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`

func pidFile(p link.Places) string { return filepath.Join(filepath.Dir(p.Config), "link.pid") }

// install starts the program now and at every login of this user. It needs no administrator.
func install(bin string, p link.Places) error {
	if out, err := exec.Command("reg", "add", runKey, "/v", "OrbitLink", "/t", "REG_SZ", "/d", `"`+bin+`" start`, "/f").CombinedOutput(); err != nil {
		return fmt.Errorf("reg: %w: %s", err, out)
	}
	return background(bin, p)
}

// installed is the program that starts at login, or "".
func installed() string {
	out, err := exec.Command("reg", "query", runKey, "/v", "OrbitLink").Output()
	if parts := strings.Split(string(out), `"`); err == nil && len(parts) > 2 {
		return parts[1]
	}
	return ""
}

// home is where the desktop app puts the program on a computer that has none.
func home(p link.Places) string {
	if dir, err := os.UserCacheDir(); err == nil { // %LocalAppData%
		return filepath.Join(dir, "orbit-link", "orbit-link.exe")
	}
	return filepath.Join(filepath.Dir(p.Config), "orbit-link.exe")
}

func uninstall(p link.Places) error {
	_ = exec.Command("reg", "delete", runKey, "/v", "OrbitLink", "/f").Run()
	return end(p)
}

// end stops the copy that runs in the background, if it still is this program.
func end(p link.Places) error {
	b, err := os.ReadFile(pidFile(p))
	if os.IsNotExist(err) {
		return nil
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(b)))
	if err != nil {
		return os.Remove(pidFile(p))
	}
	id := strconv.Itoa(pid)
	out, _ := exec.Command("tasklist", "/FI", "PID eq "+id, "/FO", "CSV", "/NH").Output()
	if strings.Contains(strings.ToLower(string(out)), "orbit-link") {
		if err := exec.Command("taskkill", "/T", "/F", "/PID", id).Run(); err != nil {
			return err
		}
	}
	return os.Remove(pidFile(p))
}

// background runs the program without a window and lets this one end.
func background(bin string, p link.Places) error {
	if err := end(p); err != nil {
		return err
	}
	if st, err := os.Stat(p.Log); err == nil && st.Size() > 1<<20 {
		_ = os.Rename(p.Log, p.Log+".old")
	}
	log, err := os.OpenFile(p.Log, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer log.Close()
	const noWindow, newGroup = 0x08000000, 0x00000200
	c := exec.Command(bin)
	c.Stdout, c.Stderr = log, log
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: noWindow | newGroup}
	if err := c.Start(); err != nil {
		return err
	}
	return os.WriteFile(pidFile(p), []byte(strconv.Itoa(c.Process.Pid)), 0o600)
}

// quiet runs read without showing what is typed.
func quiet(read func() (string, error)) (string, error) {
	k := syscall.NewLazyDLL("kernel32.dll")
	get, set := k.NewProc("GetConsoleMode"), k.NewProc("SetConsoleMode")
	const echo = 4
	var mode uint32
	if ok, _, _ := get.Call(os.Stdin.Fd(), uintptr(unsafe.Pointer(&mode))); ok != 0 {
		_, _, _ = set.Call(os.Stdin.Fd(), uintptr(mode&^echo))
		defer func() { _, _, _ = set.Call(os.Stdin.Fd(), uintptr(mode)); fmt.Println() }()
	}
	return read()
}
