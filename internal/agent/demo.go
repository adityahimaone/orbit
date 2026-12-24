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
