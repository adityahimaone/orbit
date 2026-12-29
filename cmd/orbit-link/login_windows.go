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

var queryName = syscall.NewLazyDLL("kernel32.dll").NewProc("QueryFullProcessImageNameW")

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

// endOthers stops copies of the installed program that link.pid does not know, such as one that
// was started by hand. They would keep the socket and the key of this computer busy.
func endOthers(bin string) {
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return
	}
	defer syscall.CloseHandle(snap)
	e := syscall.ProcessEntry32{}
	e.Size = uint32(unsafe.Sizeof(e))
	for err = syscall.Process32First(snap, &e); err == nil; err = syscall.Process32Next(snap, &e) {
		pid := int(e.ProcessID)
		if pid == os.Getpid() || pid == os.Getppid() || !strings.HasPrefix(strings.ToLower(syscall.UTF16ToString(e.ExeFile[:])), "orbit-link") {
			continue
		}
		// The name of a program that was replaced is that of the file it became.
		if file := programOf(e.ProcessID); strings.HasPrefix(strings.ToLower(file), strings.ToLower(bin)) {
			_ = exec.Command("taskkill", "/T", "/F", "/PID", strconv.Itoa(pid)).Run()
		}
	}
}

// programOf is the file that a process of this user runs, or "".
func programOf(pid uint32) string {
	const limited = 0x1000
	h, err := syscall.OpenProcess(limited, false, pid)
	if err != nil {
		return ""
	}
	defer syscall.CloseHandle(h)
	buf := make([]uint16, 1024)
	n := uint32(len(buf))
	if ok, _, _ := queryName.Call(uintptr(h), 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&n))); ok == 0 {
		return ""
	}
	return syscall.UTF16ToString(buf[:n])
}

// background runs the program without a window and lets this one end.
func background(bin string, p link.Places) error {
	if err := end(p); err != nil {
		return err
	}
	endOthers(bin)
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
