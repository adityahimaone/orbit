package agent

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Unit is the state of one systemd service. Unknown numbers stay nil.
type Unit struct {
	Name     string `json:"name"`
	Active   string `json:"active"`
	Sub      string `json:"sub"`
	Since    *int64 `json:"since"`
	Restarts *int64 `json:"restarts"`
	Memory   *int64 `json:"memory"`
	// Counted by systemd since the service started. Traffic needs IPAccounting=, disk IOAccounting=.
	CPU     *int64 `json:"cpu_ns"`
	Tasks   *int64 `json:"tasks"`
	IORead  *int64 `json:"io_read"`
	IOWrite *int64 `json:"io_write"`
	NetIn   *int64 `json:"net_in"`
	NetOut  *int64 `json:"net_out"`
}

// Timer is one systemd timer with the result of the service it starts.
type Timer struct {
	Name   string `json:"name"`
	Active string `json:"active"`
	Result string `json:"result"`
	Last   *int64 `json:"last"`
	Next   *int64 `json:"next"`
}

// ServiceReport is everything the agent says about systemd: no logs, commands or environment.
type ServiceReport struct {
	CollectedAt string  `json:"collected_at,omitempty"`
	Units       []Unit  `json:"units"`
	Timers      []Timer `json:"timers"`
	Host        *Host   `json:"host,omitempty"`
	Error       string  `json:"error,omitempty"`
}

var unitName = regexp.MustCompile(`^[A-Za-z0-9_@.][A-Za-z0-9_@.-]{0,79}$`)

// UnitList reads an allowlist from the environment. Names are written without a suffix.
func UnitList(v string) ([]string, error) {
	out := strings.FieldsFunc(v, func(r rune) bool { return r == ',' || r == ' ' || r == '\t' })
	if len(out) > 40 {
		return nil, errors.New("at most 40 units")
	}
	for i, n := range out {
		out[i] = strings.TrimSuffix(strings.TrimSuffix(n, ".service"), ".timer")
		if !unitName.MatchString(out[i]) {
			return nil, fmt.Errorf("unit name %q", n)
		}
	}
	return out, nil
}

type show func(ctx context.Context, properties string, units []string) ([]byte, error)

func systemctl(ctx context.Context, properties string, units []string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, "systemctl", append([]string{"show", "--property=" + properties, "--"}, units...)...)
	// Fixed language and zone, so that times have one readable form.
	cmd.Env = append(os.Environ(), "LC_ALL=C", "TZ=UTC")
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	b, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("systemctl: %w: %.200s", err, strings.TrimSpace(stderr.String()))
	}
	return b, nil
}

// query returns one property map per unit, in the order asked.
func query(ctx context.Context, run show, properties string, names []string, suffix string) ([]map[string]string, error) {
	if len(names) == 0 {
		return nil, nil
	}
	units := make([]string, len(names))
	for i, n := range names {
		units[i] = n + suffix
	}
	b, err := run(ctx, properties, units)
	if err != nil {
		return nil, err
	}
	var out []map[string]string
	for block := range strings.SplitSeq(strings.TrimSpace(string(b)), "\n\n") {
		m := map[string]string{}
		for line := range strings.SplitSeq(block, "\n") {
			if k, v, ok := strings.Cut(line, "="); ok {
				m[k] = v
			}
		}
		out = append(out, m)
	}
	// A wrong count would pin one unit's state on another.
	if len(out) != len(names) {
		return nil, fmt.Errorf("systemctl: %d answers for %d units", len(out), len(names))
	}
	return out, nil
}

func number(v string) *int64 {
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil || n < 0 { // "[not set]", or a value past int64 that means the same
		return nil
	}
	return &n
}

func when(v string) *int64 {
	t, err := time.Parse("Mon 2006-01-02 15:04:05 MST", v)
	if err != nil { // empty or "n/a"
		return nil
	}
	n := t.Unix()
	return &n
}

// A unit that does not exist reads as "inactive", which hides a typo or a removed service.
func active(m map[string]string) string {
	if m["LoadState"] != "loaded" && m["LoadState"] != "" {
		return m["LoadState"]
	}
	return m["ActiveState"]
}

func services(ctx context.Context, run show, units, timers []string) (ServiceReport, error) {
	r := ServiceReport{Units: []Unit{}, Timers: []Timer{}}
	states, err := query(ctx, run, "LoadState,ActiveState,SubState,ActiveEnterTimestamp,NRestarts,CPUUsageNSec,TasksCurrent,IOReadBytes,IOWriteBytes,IPIngressBytes,IPEgressBytes,MemoryCurrent", units, ".service")
	if err != nil {
		return r, err
	}
	for i, m := range states {
		r.Units = append(r.Units, Unit{Name: units[i], Active: active(m), Sub: m["SubState"], Since: when(m["ActiveEnterTimestamp"]), Restarts: number(m["NRestarts"]), Memory: number(m["MemoryCurrent"]),
			CPU: number(m["CPUUsageNSec"]), Tasks: number(m["TasksCurrent"]), IORead: number(m["IOReadBytes"]), IOWrite: number(m["IOWriteBytes"]), NetIn: number(m["IPIngressBytes"]), NetOut: number(m["IPEgressBytes"])})
	}
	plans, err := query(ctx, run, "LoadState,ActiveState,LastTriggerUSec,NextElapseUSecRealtime", timers, ".timer")
	if err != nil {
		return r, err
	}
	jobs, err := query(ctx, run, "Result", timers, ".service")
	if err != nil {
		return r, err
	}
	for i, m := range plans {
		r.Timers = append(r.Timers, Timer{Name: timers[i], Active: active(m), Result: jobs[i]["Result"], Last: when(m["LastTriggerUSec"]), Next: when(m["NextElapseUSecRealtime"])})
	}
	return r, nil
}

// Services asks systemd about the listed units. A failure is reported, never hidden.
func Services(ctx context.Context, units, timers []string) ServiceReport {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	r, err := services(ctx, systemctl, units, timers)
	if err != nil {
		return ServiceReport{Error: err.Error()}
	}
	r.CollectedAt = time.Now().UTC().Format(time.RFC3339Nano)
	r.Host = readHost("/proc")
	return r
}
