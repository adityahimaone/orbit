package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// PingEvery is how often each device is pinged.
const PingEvery = 5 * time.Second

// keep bounds what waits to be sent when Orbit can not be reached: ten minutes.
const keep = 120

// Trace is what the pings of one device found: milliseconds, -1 for no answer, and how the
// last answer travelled: "direct", "derp" or "peer".
type Trace struct {
	MS  []int  `json:"ms"`
	Via string `json:"via"`
}

// Net is the pings since the last push. At is the time of the first one.
type Net struct {
	At    int64             `json:"at"`
	Step  int               `json:"step"`
	Nodes map[string]*Trace `json:"nodes"`
}

// Target is one device to ping.
type Target struct {
	Name, IP string
	Online   bool
}

func parseTargets(b []byte) ([]Target, error) {
	var s struct {
		Peer map[string]*struct {
			HostName     string
			DNSName      string
			TailscaleIPs []string
			Online       bool
		}
	}
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, fmt.Errorf("tailscale status: %w", err)
	}
	out := []Target{}
	for _, p := range s.Peer {
		if name := tailnetName(p.DNSName, p.HostName); name != "" && len(p.TailscaleIPs) > 0 {
			out = append(out, Target{name, p.TailscaleIPs[0], p.Online})
		}
	}
	return out, nil
}

var pong = regexp.MustCompile(`(?m)^pong from .* via (.+) in ([0-9.]+)(ms|s)\s*$`)

// parsePing reads the answer of "tailscale ping". ok is false when there was none.
func parsePing(out string) (ms int, via string, ok bool) {
	m := pong.FindStringSubmatch(out)
	if m == nil {
		return -1, "", false
	}
	v, err := strconv.ParseFloat(m[2], 64)
	if err != nil {
		return -1, "", false
	}
	if m[3] == "s" {
		v *= 1000
	}
	via = "direct"
	if strings.HasPrefix(m[1], "DERP(") {
		via = "derp"
	} else if strings.HasPrefix(m[1], "peer-relay(") {
		via = "peer"
	}
	return int(math.Round(v)), via, true
}

// Pinger pings every device and keeps the answers until they are taken.
type Pinger struct {
	bin string
	mu  sync.Mutex
	net Net
}

func NewPinger(bin string) *Pinger { return &Pinger{bin: bin} }

func (p *Pinger) add(name string, ms int, via string, now time.Time) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.net.Nodes == nil {
		p.net = Net{At: now.Unix(), Step: int(PingEvery / time.Second), Nodes: map[string]*Trace{}}
	}
	t := p.net.Nodes[name]
	if t == nil {
		t = &Trace{}
		p.net.Nodes[name] = t
	}
	if len(t.MS) >= keep {
		t.MS = t.MS[1:]
	}
	t.MS = append(t.MS, ms)
	if via != "" {
		t.Via = via
	}
}

// Take returns what was collected and starts over. It returns nil when there is nothing.
func (p *Pinger) Take() *Net {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.net.Nodes == nil {
		return nil
	}
	out := p.net
	p.net = Net{}
	return &out
}

func (p *Pinger) round(ctx context.Context) {
	b, err := exec.CommandContext(ctx, p.bin, "status", "--json").Output()
	if err != nil {
		return
	}
	targets, err := parseTargets(b)
	if err != nil {
		return
	}
	var wg sync.WaitGroup
	for _, t := range targets {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ms, via := -1, ""
			if t.Online {
				wait, cancel := context.WithTimeout(ctx, PingEvery-time.Second)
				defer cancel()
				// The address comes from tailscale itself, never from Orbit.
				out, _ := exec.CommandContext(wait, p.bin, "ping", "--c", "1", "--until-direct=false", "--timeout", "3s", t.IP).Output()
				ms, via, _ = parsePing(string(out))
			}
			p.add(t.Name, ms, via, time.Now())
		}()
	}
	wg.Wait()
}

// Run pings until ctx is done.
func (p *Pinger) Run(ctx context.Context) {
	t := time.NewTicker(PingEvery)
	defer t.Stop()
	for {
		p.round(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
