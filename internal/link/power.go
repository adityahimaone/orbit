package link

// Power: Orbit asks this computer to turn another one on or off. Orbit names a target from
// link.json and an action. The program and its arguments are only in the file.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// PowerTarget is one computer that can be turned on or off. Each command is a program with
// its arguments, run without a shell.
type PowerTarget struct {
	ID string `json:"id"`
	// Device is its name in Tailscale, so that Orbit shows the buttons with it.
	Device   string   `json:"device"`
	On       []string `json:"on,omitempty"`
	Shutdown []string `json:"shutdown,omitempty"`
	Cut      []string `json:"cut,omitempty"`
	// Live prints the plug as JSON, such as {"switch": true, "power_w": 12.5}.
	Live []string `json:"live,omitempty"`
	// Energy prints {"today_kwh", "total_kwh", "daily"} as JSON. Tariff is the price of a kWh.
	Energy []string `json:"energy,omitempty"`
	Tariff float64  `json:"tariff,omitempty"`
}

const (
	maxPower    = 4
	powerLimit  = 5 * time.Minute
	readLimit   = 30 * time.Second
	energyEvery = 5 * time.Minute
)

func checkPower(list []PowerTarget) error {
	if len(list) > maxPower {
		return fmt.Errorf("at most %d targets", maxPower)
	}
	seen := map[string]bool{}
	for _, t := range list {
		if !nameRe.MatchString(t.ID) || seen[t.ID] {
			return fmt.Errorf("id %q must be unique, in lower case letters, digits and dashes", t.ID)
		}
		seen[t.ID] = true
		if t.Device == "" || len(t.Device) > 100 || office.MatchString(t.Device) {
			return fmt.Errorf("%s: name the device; office machines are not allowed", t.ID)
		}
		if len(t.On)+len(t.Shutdown)+len(t.Cut) == 0 || t.Tariff < 0 {
			return fmt.Errorf("%s: set on, shutdown or cut", t.ID)
		}
		for _, argv := range [][]string{t.On, t.Shutdown, t.Cut, t.Live, t.Energy} {
			if len(argv) > 0 && !filepath.IsAbs(argv[0]) && !strings.HasPrefix(argv[0], "/") {
				return fmt.Errorf("%s: %q needs its full path", t.ID, argv[0])
			}
		}
	}
	return nil
}

func (t PowerTarget) action(name string) []string {
	return map[string][]string{"on": t.On, "shutdown": t.Shutdown, "cut": t.Cut}[name]
}

type powerResult struct {
	Action string `json:"action"`
	OK     bool   `json:"ok"`
	At     int64  `json:"at"`
	Output string `json:"output"`
}

type powerState struct {
	busy     string
	since    int64
	last     *powerResult
	energy   json.RawMessage
	energyAt time.Time
}

// Plugs runs the power commands, one at a time for each target.
type Plugs struct {
	targets []PowerTarget
	drop    []string // names of secrets that the commands must not see
	mu      sync.Mutex
	state   map[string]*powerState
	wg      sync.WaitGroup
}

func NewPlugs(targets []PowerTarget, drop []string) *Plugs {
	p := &Plugs{targets: targets, drop: drop, state: map[string]*powerState{}}
	for _, t := range targets {
		p.state[t.ID] = &powerState{}
	}
	return p
}

// Offer is what Orbit learns: names and which buttons there are, never a command.
func (p *Plugs) Offer() []map[string]any {
	list := []map[string]any{}
	for _, t := range p.targets {
		actions := []string{}
		for _, a := range []string{"on", "shutdown", "cut"} {
			if len(t.action(a)) > 0 {
				actions = append(actions, a)
			}
		}
		list = append(list, map[string]any{"id": t.ID, "device": t.Device, "actions": actions, "energy": len(t.Energy) > 0})
	}
	return list
}

var (
	errNoTarget  = &Error{Code: "not_shared", Message: "link.json has no such power target or action"}
	errPowerBusy = &Error{Code: "too_busy", Message: "another power action is still running"}
)

func (p *Plugs) find(id string) (PowerTarget, *powerState, bool) {
	for _, t := range p.targets {
		if t.ID == id {
			return t, p.state[id], true
		}
	}
	return PowerTarget{}, nil, false
}

func (p *Plugs) run(ctx context.Context, argv []string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, argv[0], argv[1:]...)
	// The token of Orbit and the secrets of servers are not for these programs.
	cmd.Env = slices.DeleteFunc(os.Environ(), func(kv string) bool {
		name, _, _ := strings.Cut(kv, "=")
		return strings.HasPrefix(name, "ORBIT_") || strings.HasPrefix(name, "CF_ACCESS_") || slices.Contains(p.drop, name)
	})
	cmd.WaitDelay = time.Second
	return cmd.CombinedOutput()
}

// Do starts an action, or answers "status" with what is known. An action goes on after the
// answer, because booting a computer takes minutes.
func (p *Plugs) Do(ctx context.Context, id, action string) (json.RawMessage, error) {
	t, s, ok := p.find(id)
	if !ok {
		return nil, errNoTarget
	}
	if action != "status" {
		argv := t.action(action)
		if len(argv) == 0 {
			return nil, errNoTarget
		}
		p.mu.Lock()
		defer p.mu.Unlock()
		if s.busy != "" {
			return nil, errPowerBusy
		}
		s.busy, s.since = action, time.Now().Unix()
		p.wg.Add(1)
		go func() {
			defer p.wg.Done()
			// Not the connection's context: a lost network must not stop half a restart.
			work, cancel := context.WithTimeout(context.Background(), powerLimit)
			defer cancel()
			out, err := p.run(work, argv)
			p.mu.Lock()
			defer p.mu.Unlock()
			s.busy, s.last = "", &powerResult{action, err == nil, time.Now().Unix(), lastBytes(out, 2000)}
		}()
		return json.Marshal(map[string]any{"busy": action})
	}
	reply := map[string]any{}
	read := func(argv []string) json.RawMessage {
		if len(argv) == 0 {
			return nil
		}
		work, cancel := context.WithTimeout(ctx, readLimit)
		defer cancel()
		out, err := p.run(work, argv)
		if err != nil || !json.Valid(out) || len(out) > 64<<10 {
			return nil
		}
		return out
	}
	if v := read(t.Live); v != nil {
		reply["live"] = v
	}
	p.mu.Lock()
	energy, old := s.energy, time.Since(s.energyAt) > energyEvery
	p.mu.Unlock()
	if old {
		// The Tuya cloud counts its calls, so the history is not asked for every time.
		if v := read(t.Energy); v != nil {
			energy = v
			p.mu.Lock()
			s.energy, s.energyAt = v, time.Now()
			p.mu.Unlock()
		}
	}
	if energy != nil {
		reply["energy"], reply["tariff"] = energy, t.Tariff
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	reply["busy"], reply["since"], reply["last"] = s.busy, s.since, s.last
	b, err := json.Marshal(reply)
	if err != nil {
		return nil, errors.New("status does not fit")
	}
	return b, nil
}

func (p *Plugs) idle() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, s := range p.state {
		if s.busy != "" {
			return false
		}
	}
	return true
}

// Wait is for stopping: actions that started are allowed to finish.
func (p *Plugs) Wait() { p.wg.Wait() }

func lastBytes(b []byte, n int) string {
	if len(b) > n {
		b = b[len(b)-n:]
	}
	return strings.ToValidUTF8(strings.TrimSpace(string(b)), "")
}
