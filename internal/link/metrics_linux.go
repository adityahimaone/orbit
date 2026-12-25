package link

import (
	"context"
	"os/exec"
)

func hide(*exec.Cmd) {}

func local(ctx context.Context) Reading { return parseLinux(output(ctx, "sh", "-c", linuxReport)) }
