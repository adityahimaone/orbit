package agent

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Host is the whole machine the agent runs on: CPU time in ticks since boot, memory in bytes.
type Host struct {
	CPUBusy  *int64 `json:"cpu_busy"`
	CPUTotal *int64 `json:"cpu_total"`
	MemUsed  *int64 `json:"mem_used"`
	MemTotal *int64 `json:"mem_total"`
}

// readHost reads /proc. What can not be read stays nil.
func readHost(proc string) *Host {
	h := &Host{}
	if b, err := os.ReadFile(filepath.Join(proc, "stat")); err == nil {
		line, _, _ := strings.Cut(string(b), "\n")
		// cpu user nice system idle iowait irq softirq steal; guest time is already in user.
		if f := strings.Fields(line); len(f) >= 9 && f[0] == "cpu" {
			var total, idle int64
			for i, v := range f[1:9] {
				n := number(v)
				if n == nil {
					return nil
				}
				total += *n
				if i == 3 || i == 4 {
					idle += *n
				}
			}
			busy := total - idle
			h.CPUBusy, h.CPUTotal = &busy, &total
		}
	}
	if b, err := os.ReadFile(filepath.Join(proc, "meminfo")); err == nil {
		kb := map[string]int64{}
		for line := range strings.SplitSeq(string(b), "\n") {
			if f := strings.Fields(line); len(f) >= 2 {
				if n, err := strconv.ParseInt(f[1], 10, 64); err == nil {
					kb[strings.TrimSuffix(f[0], ":")] = n
				}
			}
		}
		total, available := kb["MemTotal"], kb["MemAvailable"]
		if total > 0 && available > 0 && available <= total {
			used, all := (total-available)*1024, total*1024
			h.MemUsed, h.MemTotal = &used, &all
		}
	}
	if h.CPUTotal == nil && h.MemTotal == nil {
		return nil
	}
	return h
}
