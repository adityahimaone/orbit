//go:build unix

package link

import (
	"os/exec"
	"syscall"
)

// group gives the command its own process group, so that its helpers end with it.
func group(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} }

func stop(c *exec.Cmd) { _ = syscall.Kill(-c.Process.Pid, syscall.SIGKILL) }
