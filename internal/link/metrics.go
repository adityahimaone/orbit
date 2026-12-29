package link

// Metrics: how busy and how full this computer is, and the Linux servers that link.json
// names for a look over ssh. Orbit asks for nothing; this computer sends every minute.

import (
	"context"
	"os"
	"os/exec"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Reading is one computer at one moment. What can not be read stays out.
type Reading struct {
	Host      string   `json:"host"`
	CPU       *float64 `json:"cpu_pct,omitempty"`
	Mem       *float64 `json:"mem_pct,omitempty"`
	Disk      *float64 `json:"disk_pct,omitempty"`
	Load      string   `json:"load,omitempty"`
	Uptime    int64    `json:"uptime,omitempty"`
	MemTotal  uint64   `json:"mem_total,omitempty"`
	DiskTotal uint64   `json:"disk_total,omitempty"`
	GPU       *GPU     `json:"gpu,omitempty"`
	Battery   *Battery `json:"battery,omitempty"`
	Care
}

// Care is what only Orbit Desktop can read on a Mac. It tells orbit-link, which sends it on.
type Care struct {
	Temp        *float64 `json:"temp_c,omitempty"`
	Fan         *float64 `json:"fan_rpm,omitempty"`
	Pressure    string   `json:"mem_pressure,omitempty"`
	Reclaimable *uint64  `json:"reclaimable_bytes,omitempty"`
}

type GPU struct {
	Util     float64 `json:"util_pct"`
	Temp     float64 `json:"temp_c"`
	MemUsed  uint64  `json:"mem_used"`
	MemTotal uint64  `json:"mem_total"`
}

type Battery struct {
	Pct      float64 `json:"pct"`
	Charging bool    `json:"charging"`
}

// Probe is a Linux server without orbit-link that this computer looks at over ssh.
type Probe struct {
	Device string `json:"device"`
	SSH    string `json:"ssh"`
}

const (
	maxProbes    = 12
	metricsEvery = time.Minute
	// linuxReport is the only command a probe runs.
	linuxReport = `head -n1 /proc/stat; sleep 1; head -n1 /proc/stat; grep -E '^(MemTotal|MemAvailable):' /proc/meminfo; echo "load $(cat /proc/loadavg)"; echo "up $(cat /proc/uptime)"; echo "disk $(df -Pk / | tail -n1)"`
)

func pct(part, whole float64) *float64 {
	if whole <= 0 || part < 0 || part > whole {
		return nil
	}
	v := float64(int(part/whole*1000+0.5)) / 10
	return &v
}

func number(s string) float64 {
	v, _ := strconv.ParseFloat(strings.TrimSpace(s), 64)
	return v
}

// cpuTimes reads a "cpu" line of /proc/stat into busy and total ticks.
func cpuTimes(f []string) (busy, total float64) {
	for i, v := range f[1:] {
		if i >= 8 { // guest time is already in user time
			break
		}
		total += number(v)
		if i != 3 && i != 4 { // idle and iowait
			busy += number(v)
		}
	}
	return busy, total
}

// parseLinux reads the output of linuxReport.
func parseLinux(out string) Reading {
	var r Reading
	var busy, total []float64
	var memTotal, memFree float64
	for line := range strings.Lines(out) {
		f := strings.Fields(line)
		if len(f) < 2 {
			continue
		}
		switch f[0] {
		case "cpu":
			b, t := cpuTimes(f)
			busy, total = append(busy, b), append(total, t)
		case "MemTotal:":
			memTotal = number(f[1]) * 1024
		case "MemAvailable:":
			memFree = number(f[1]) * 1024
		case "load":
			r.Load = f[1]
		case "up":
			r.Uptime = int64(number(f[1]))
		case "disk": // filesystem, blocks, used, available, ...
			if len(f) > 4 {
				used, free := number(f[3]), number(f[4])
				r.Disk, r.DiskTotal = pct(used, used+free), uint64(number(f[2]))*1024
			}
		}
	}
	if len(total) == 2 {
		r.CPU = pct(busy[1]-busy[0], total[1]-total[0])
	}
	if memTotal > 0 && memFree > 0 {
		r.Mem, r.MemTotal = pct(memTotal-memFree, memTotal), uint64(memTotal)
	}
	return r
}

func parseGPU(line string) *GPU {
	f := strings.Split(firstLine(line), ",")
	if len(f) != 4 {
		return nil
	}
	const mib = 1 << 20
	return &GPU{Util: number(f[0]), Temp: number(f[1]), MemUsed: uint64(number(f[2])) * mib, MemTotal: uint64(number(f[3])) * mib}
}

func output(ctx context.Context, name string, args ...string) string {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.WaitDelay = time.Second
	hide(cmd)
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// Metrics collects the readings.
type Metrics struct {
	Probes []Probe
	drop   []string
}

func NewMetrics(probes []Probe, drop []string) *Metrics { return &Metrics{Probes: probes, drop: drop} }

func (m *Metrics) probe(ctx context.Context, p Probe) (Reading, bool) {
	cmd := exec.CommandContext(ctx, "ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=8",
		"-o", "ForwardAgent=no", "-o", "ClearAllForwardings=yes", "--", p.SSH, linuxReport)
	cmd.WaitDelay = time.Second
	cmd.Env = slices.DeleteFunc(os.Environ(), func(kv string) bool {
		name, _, _ := strings.Cut(kv, "=")
		return strings.HasPrefix(name, "ORBIT_") || strings.HasPrefix(name, "CF_ACCESS_") || slices.Contains(m.drop, name)
	})
	out, err := cmd.Output()
	if err != nil {
		return Reading{}, false
	}
	r := parseLinux(string(out))
	r.Host = p.Device
	return r, r.Mem != nil || r.Disk != nil
}

// Read is this computer first, then every probe that answered.
func (m *Metrics) Read(ctx context.Context) []Reading {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	self := local(ctx)
	self.Host, _ = os.Hostname()
	if runtime.GOOS != "darwin" {
		self.GPU = parseGPU(output(ctx, "nvidia-smi", "--query-gpu=utilization.gpu,temperature.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"))
	}
	found := make([]*Reading, len(m.Probes))
	var wg sync.WaitGroup
	for i, p := range m.Probes {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if r, ok := m.probe(ctx, p); ok {
				found[i] = &r
			}
		}()
	}
	wg.Wait()
	all := []Reading{self}
	for _, r := range found {
		if r != nil {
			all = append(all, *r)
		}
	}
	return all
}
