package link

import (
	"os/exec"
	"strconv"
	"syscall"
)

// group keeps a console window from opening for every server.
func group(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true} }

// stop ends the command with its helpers: npx is a script that starts the real server.
func stop(c *exec.Cmd) {
	kill := exec.Command("taskkill", "/T", "/F", "/PID", strconv.Itoa(c.Process.Pid))
	group(kill)
	if kill.Run() != nil {
		_ = c.Process.Kill()
	}
}

// terminate ends the command with its helpers: Windows has no gentler way for a hidden process.
func terminate(c *exec.Cmd) { stop(c) }
