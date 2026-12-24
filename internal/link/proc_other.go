//go:build !unix

package link

import "os/exec"

func group(*exec.Cmd) {}

func stop(c *exec.Cmd) { _ = c.Process.Kill() }
