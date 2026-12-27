package agent

import (
	"context"
	"time"
)

// Demo returns sample sources for local development.
func Demo() map[string]Source {
	node := func(name, os string, on bool) Node {
		return Node{Name: name, OS: os, Online: &on, LastSeen: "2026-12-24T06:00:00Z"}
	}
	with := func(n Node, load string, mem, disk float64) Node {
		n.LoadAvg, n.MemPct, n.DiskPct = &load, &mem, &disk
		return n
	}
	return map[string]Source{
		"tailscale": func(context.Context) (any, time.Time, error) {
			self := node("vps-sg", "linux", true)
			self.Self = true
			return []Node{self, node("tokyo", "linux", false), node("germany", "linux", true),
				node("macbook", "macOS", true), node("windows", "windows", true), node("us-sandbox", "linux", false)}, time.Now(), nil
		},
		"tailmon": func(context.Context) (any, time.Time, error) {
			return []Node{with(node("vps-sg", "linux", true), "0.68", 61, 91), with(node("germany", "linux", true), "0.08", 40, 42),
				with(node("macbook", "macOS", true), "2.10", 72, 63), with(node("windows", "windows", true), "0.40", 33, 55)}, time.Now(), nil
		},
	}
}

// DemoServices matches the demo monitors of the Worker.
func DemoServices() ServiceReport {
	now := time.Now()
	at := func(d time.Duration) *int64 { n := now.Add(d).Unix(); return &n }
	mb := func(n int64) *int64 { n <<= 20; return &n }
	zero, twelve := int64(0), int64(12)
	up := func(name string, days time.Duration, mem int64) Unit {
		return Unit{Name: name, Active: "active", Sub: "running", Since: at(-days * 24 * time.Hour), Restarts: &zero, Memory: mb(mem)}
	}
	// Counters that grow with the clock, so that the charts have something to draw.
	units := []Unit{
		up("vps-9router", 9, 212), up("vps-idx-gateway", 3, 96), up("vps-social-vault", 21, 38), up("vps-switchyard-studio", 5, 61), up("vps-tailmon", 21, 24),
		{Name: "vps-job-agent", Active: "failed", Sub: "failed", Restarts: &twelve},
		up("caddy", 40, 47), up("syncthing", 40, 88), up("vps-node-agent", 12, 15), up("nouride", 8, 52),
	}
	for i := range units {
		if units[i].Active != "active" {
			continue
		}
		count := func(per int64) *int64 { n := (now.Unix() % 1_000_000) * per * int64(i+1); return &n }
		tasks := int64(8 + i)
		units[i].CPU, units[i].Tasks, units[i].NetIn, units[i].NetOut = count(2_000_000), &tasks, count(900), count(2400)
	}
	ticks, total := (now.Unix()%1_000_000)*30, (now.Unix()%1_000_000)*200
	used, all := int64(2300)<<20, int64(4096)<<20
	return ServiceReport{
		Host:        &Host{CPUBusy: &ticks, CPUTotal: &total, MemUsed: &used, MemTotal: &all},
		CollectedAt: now.UTC().Format(time.RFC3339Nano),
		Units:       units,
		Timers: []Timer{
			{Name: "vps-backup", Active: "active", Result: "success", Last: at(-4 * 24 * time.Hour), Next: at(3 * 24 * time.Hour)},
			{Name: "vps-verify-backup", Active: "active", Result: "success", Last: at(-23 * 24 * time.Hour), Next: at(8 * 24 * time.Hour)},
			{Name: "vps-idx-eod", Active: "active", Result: "exit-code", Last: at(-18 * time.Hour), Next: at(6 * time.Hour)},
			{Name: "vps-watchdog", Active: "active", Result: "success", Last: at(-7 * time.Minute)},
		},
	}
}
