package link

import (
	"context"
	"os/exec"
	"regexp"
	"runtime"
	"strings"
	"time"
)

func hide(*exec.Cmd) {}

var (
	pageSize = regexp.MustCompile(`page size of (\d+) bytes`)
	battery  = regexp.MustCompile(`(\d+)%; (\w+)`)
	bootSec  = regexp.MustCompile(`sec = (\d+)`)
)

func local(ctx context.Context) Reading {
	var r Reading
	vm := output(ctx, "vm_stat")
	total := number(output(ctx, "sysctl", "-n", "hw.memsize"))
	if m := pageSize.FindStringSubmatch(vm); m != nil && total > 0 {
		pages := func(name string) float64 {
			return number(strings.TrimSuffix(field(vm, name), ".")) * number(m[1])
		}
		// What Activity Monitor counts as used: app memory, wired and compressed.
		used := pages("Pages active") + pages("Pages wired down") + pages("Pages occupied by compressor")
		r.Mem, r.MemTotal = pct(used, total), uint64(total)
	}
	// The data volume holds the files; "/" is the sealed system volume.
	if f := strings.Fields(lastLine(output(ctx, "df", "-k", "/System/Volumes/Data"))); len(f) > 3 {
		used, free := number(f[2]), number(f[3])
		r.Disk, r.DiskTotal = pct(used, used+free), uint64(number(f[1]))*1024
	}
	if f := strings.Fields(strings.Trim(output(ctx, "sysctl", "-n", "vm.loadavg"), "{} ")); len(f) > 0 {
		r.Load = f[0]
		r.CPU = pct(min(number(f[0]), float64(runtime.NumCPU())), float64(runtime.NumCPU()))
	}
	if m := bootSec.FindStringSubmatch(output(ctx, "sysctl", "-n", "kern.boottime")); m != nil {
		r.Uptime = time.Now().Unix() - int64(number(m[1]))
	}
	if m := battery.FindStringSubmatch(output(ctx, "pmset", "-g", "batt")); m != nil {
		r.Battery = &Battery{Pct: number(m[1]), Charging: m[2] != "discharging"}
	}
	return r
}
