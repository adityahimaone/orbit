//go:build unix

package link

import (
	"os/exec"
	"syscall"
)

// group gives the command its own process group, so that its helpers end with it.
func group(c *exec.Cmd) { c.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} }

func stop(c *exec.Cmd) { _ = syscall.Kill(-c.Process.Pid, syscall.SIGKILL) }

// terminate asks the command and its helpers to end. stop is for those that do not.
func terminate(c *exec.Cmd) { _ = syscall.Kill(-c.Process.Pid, syscall.SIGTERM) }
