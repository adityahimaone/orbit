package link

import (
	"context"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// Specs is what this computer says about its hardware, so the Devices page can show it. It
// is read once per connection. What can not be read is left out.
func Specs() map[string]any {
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	read := func(name string, args ...string) string {
		out, err := exec.CommandContext(ctx, name, args...).Output()
		if err != nil {
			return ""
		}
		return strings.TrimSpace(string(out))
	}
	m := map[string]any{"cores": runtime.NumCPU()}
	if h, err := os.Hostname(); err == nil {
		m["host"] = h
	}
	text := func(key, v string) {
		if v = strings.TrimSpace(v); v != "" && len(v) <= 120 {
			m[key] = v
		}
	}
	number := func(key, v string, unit uint64) {
		if n, err := strconv.ParseUint(strings.TrimSpace(v), 10, 64); err == nil && n > 0 {
			m[key] = n * unit
		}
	}
	switch runtime.GOOS {
	case "darwin":
		text("cpu", read("sysctl", "-n", "machdep.cpu.brand_string"))
		number("mem_total", read("sysctl", "-n", "hw.memsize"), 1)
		if v := read("sw_vers", "-productVersion"); v != "" {
			text("os", "macOS "+v)
		}
		// df prints 1024-byte blocks: filesystem, blocks, used, ...
		if f := strings.Fields(lastLine(read("df", "-k", "/"))); len(f) > 1 {
			number("disk_total", f[1], 1024)
		}
	case "windows":
		ps := func(script string) string {
			return read("powershell", "-NoProfile", "-NonInteractive", "-Command", script)
		}
		text("cpu", ps("(Get-CimInstance Win32_Processor | Select-Object -First 1).Name"))
		number("mem_total", ps("(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory"), 1)
		text("gpu", ps("(Get-CimInstance Win32_VideoController | Sort-Object AdapterRAM -Descending | Select-Object -First 1).Name"))
		text("os", ps("(Get-CimInstance Win32_OperatingSystem).Caption"))
		number("disk_total", ps("(Get-CimInstance Win32_LogicalDisk -Filter \"DeviceID='C:'\").Size"), 1)
	case "linux":
		info, _ := os.ReadFile("/proc/cpuinfo")
		text("cpu", field(string(info), "model name"))
		mem, _ := os.ReadFile("/proc/meminfo")
		number("mem_total", strings.TrimSuffix(field(string(mem), "MemTotal"), " kB"), 1024)
		text("gpu", firstLine(read("nvidia-smi", "--query-gpu=name", "--format=csv,noheader")))
	}
	return m
}

func firstLine(s string) string { a, _, _ := strings.Cut(s, "\n"); return a }

func lastLine(s string) string { return s[strings.LastIndexByte(s, '\n')+1:] }

// field reads "name : value" lines, as /proc writes them.
func field(s, name string) string {
	for line := range strings.Lines(s) {
		if k, v, ok := strings.Cut(line, ":"); ok && strings.TrimSpace(k) == name {
			return strings.TrimSpace(v)
		}
	}
	return ""
}
