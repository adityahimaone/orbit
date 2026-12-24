// Package devices lists tailnet nodes. It merges two read-only sources so one
// can fail without hiding the other: `tailscale status --json` on this host and
// Tailmon's GET /api/devices.json.
package devices

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os/exec"
	"slices"
	"strings"
	"time"

	"github.com/adityahimaone/orbit/internal/module"
)

type Disk struct {
	Target string `json:"target"`
	Total  uint64 `json:"total"`
	Used   uint64 `json:"used"`
}

// Node is one device. Unknown values stay nil: the UI shows "—", never 0.
type Node struct {
	Name      string   `json:"name"`
	OS        string   `json:"os"`
	Online    *bool    `json:"online"`
	LastSeen  string   `json:"last_seen,omitempty"`
	KeyExpiry string   `json:"key_expiry,omitempty"`
	LoadAvg   *string  `json:"load_avg"`
	MemPct    *float64 `json:"mem_pct"`
	DiskPct   *float64 `json:"disk_pct"`
	Lat       *float64 `json:"lat"`
	Lon       *float64 `json:"lon"`
	Self      bool     `json:"self"` // the host Orbit runs on
}

type Module struct {
	pollers []module.Poller
	// Important lists node names whose outage needs attention.
	Important []string
	sources   module.Sources
	db        *sql.DB
	demo      bool
}

type Options struct {
	TailscaleBin, TailmonURL, TailmonToken string
	Demo                                   bool
	Important                              []string
	DB                                     *sql.DB // stores map positions; optional
}

func New(o Options, src module.Sources) *Module {
	m := &Module{Important: o.Important, sources: src, db: o.DB, demo: o.Demo}
	status, mon := tailscaleStatus(o.TailscaleBin), tailmon(o.TailmonURL, o.TailmonToken)
	if o.Demo {
		status, mon = demoStatus, demoTailmon
	}
	m.pollers = []module.Poller{{Source: "tailscale", Interval: time.Minute, Timeout: 10 * time.Second, StaleAfter: 3 * time.Minute, Fetch: status}}
	if o.Demo || o.TailmonURL != "" {
		m.pollers = append(m.pollers, module.Poller{Source: "tailmon", Interval: time.Minute, Timeout: 10 * time.Second, StaleAfter: 5 * time.Minute, Fetch: mon})
	}
	return m
}

func (m *Module) ID() string               { return "devices" }
func (m *Module) Pollers() []module.Poller { return m.pollers }

type peer struct {
	HostName, OS, LastSeen, KeyExpiry string
	Online                            bool
}

func parseStatus(b []byte) ([]Node, error) {
	var s struct {
		Self *peer
		Peer map[string]*peer
	}
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, fmt.Errorf("tailscale status: %w", err)
	}
	if s.Self == nil {
		return nil, errors.New("tailscale status: no Self entry")
	}
	out := []Node{}
	add := func(p *peer, self bool) {
		on := p.Online || self
		out = append(out, Node{Name: p.HostName, OS: p.OS, Online: &on, LastSeen: p.LastSeen, KeyExpiry: p.KeyExpiry, Self: self})
	}
	add(s.Self, true)
	for _, p := range s.Peer {
		add(p, false)
	}
	return out, nil
}

func tailscaleStatus(bin string) func(context.Context) (any, time.Time, error) {
	return func(ctx context.Context) (any, time.Time, error) {
		b, err := exec.CommandContext(ctx, bin, "status", "--json").Output()
		if err != nil {
			return nil, time.Time{}, fmt.Errorf("tailscale status: %w", err)
		}
		n, err := parseStatus(b)
		return n, time.Now(), err
	}
}

func parseTailmon(b []byte) ([]Node, time.Time, error) {
	var s struct {
		CollectedAt string `json:"collected_at"`
		Error       string `json:"error"`
		Devices     []struct {
			Hostname   string `json:"hostname"`
			OS         string `json:"os"`
			Online     bool   `json:"online"`
			LastSeen   string `json:"last_seen"`
			KeyExpiry  string `json:"key_expiry"`
			SpecStatus string `json:"spec_status"`
			LoadAvg    string `json:"load_avg"`
			MemTotal   uint64 `json:"mem_total"`
			MemUsed    uint64 `json:"mem_used"`
			Disk       []Disk `json:"disk"`
		} `json:"devices"`
	}
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, time.Time{}, fmt.Errorf("tailmon: %w", err)
	}
	at, err := time.Parse(time.RFC3339Nano, s.CollectedAt)
	if err != nil {
		return nil, time.Time{}, fmt.Errorf("tailmon: collected_at %q: %w", s.CollectedAt, err)
	}
	out := []Node{}
	for _, d := range s.Devices {
		on := d.Online
		n := Node{Name: d.Hostname, OS: d.OS, Online: &on, LastSeen: d.LastSeen, KeyExpiry: d.KeyExpiry}
		// Tailmon omits zero values, so spec_status decides whether a
		// missing number means zero or unknown.
		if d.SpecStatus == "ok" {
			if d.LoadAvg != "" {
				n.LoadAvg = &d.LoadAvg
			}
			if d.MemTotal > 0 {
				v := 100 * float64(d.MemUsed) / float64(d.MemTotal)
				n.MemPct = &v
			}
			for _, k := range d.Disk {
				if k.Total == 0 {
					continue
				}
				v := 100 * float64(k.Used) / float64(k.Total)
				if n.DiskPct == nil || v > *n.DiskPct {
					n.DiskPct = &v
				}
			}
		}
		out = append(out, n)
	}
	return out, at, nil
}

func tailmon(url, token string) func(context.Context) (any, time.Time, error) {
	// Never follow redirects: the bearer must only go to the configured URL.
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return func(ctx context.Context) (any, time.Time, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimSuffix(url, "/")+"/api/devices.json", nil)
		if err != nil {
			return nil, time.Time{}, err
		}
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		res, err := client.Do(req)
		if err != nil {
			return nil, time.Time{}, errors.New("tailmon: unreachable")
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return nil, time.Time{}, fmt.Errorf("tailmon: status %d", res.StatusCode)
		}
		var raw json.RawMessage
		if err := json.NewDecoder(http.MaxBytesReader(nil, res.Body, 4<<20)).Decode(&raw); err != nil {
			return nil, time.Time{}, fmt.Errorf("tailmon: %w", err)
		}
		return parseTailmon(raw)
	}
}

// View is the merged list with the age of each source.
type View struct {
	Nodes   []Node         `json:"nodes"`
	Sources []module.State `json:"sources"`
}

func (m *Module) view(ctx context.Context, src module.Sources) (View, error) {
	v := View{Nodes: []Node{}}
	byName := map[string]*Node{}
	for _, p := range m.pollers { // tailscale first, then tailmon
		s, err := src.Get(ctx, p)
		if err != nil {
			return v, err
		}
		v.Sources = append(v.Sources, s)
		if s.State == "never" {
			continue
		}
		var nodes []Node
		if err := json.Unmarshal(s.Payload, &nodes); err != nil {
			return v, err
		}
		for _, n := range nodes {
			if s.State != "live" { // old metrics must not look current
				n.Online, n.LoadAvg, n.MemPct, n.DiskPct = nil, nil, nil, nil
			}
			key := strings.ToLower(n.Name)
			have := byName[key]
			if have == nil {
				byName[key] = &n
				continue
			}
			have.LoadAvg, have.MemPct, have.DiskPct = n.LoadAvg, n.MemPct, n.DiskPct
			if have.Online == nil {
				have.Online = n.Online
			}
		}
	}
	if err := m.place(ctx, byName); err != nil {
		return v, err
	}
	for _, n := range byName {
		v.Nodes = append(v.Nodes, *n)
	}
	slices.SortFunc(v.Nodes, func(a, b Node) int { return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)) })
	return v, nil
}

func (m *Module) Routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/m/devices/list", func(w http.ResponseWriter, r *http.Request) {
		v, err := m.view(r.Context(), m.sources)
		if err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(v)
	})
}

// Attention raises one item per problem, never several for the same node.
func (m *Module) Attention(ctx context.Context, src module.Sources) ([]module.Item, error) {
	v, err := m.view(ctx, src)
	if err != nil {
		return nil, err
	}
	var out []module.Item
	add := func(key, sev, title, detail string) {
		out = append(out, module.Item{Key: key, Module: "devices", Severity: sev, Title: title, Detail: detail})
	}
	for _, s := range v.Sources {
		if s.State == "stale" || (s.State == "never" && s.Error != "") {
			add("devices:source:"+s.Source, "warn", "Sumber "+s.Source+" tidak memberi data baru", s.Error)
		}
	}
	for _, n := range v.Nodes {
		important := slices.ContainsFunc(m.Important, func(i string) bool { return strings.EqualFold(i, n.Name) })
		if t, err := time.Parse(time.RFC3339, n.KeyExpiry); err == nil && time.Until(t) < 14*24*time.Hour {
			add("devices:key:"+n.Name, "warn", "Kunci Tailscale "+n.Name+" hampir habis", "Kedaluwarsa "+n.KeyExpiry)
		}
		switch {
		case important && n.Online != nil && !*n.Online:
			add("devices:node:"+n.Name, "danger", n.Name+" mati", "Terakhir terlihat "+n.LastSeen)
		case n.DiskPct != nil && *n.DiskPct >= 90:
			add("devices:disk:"+n.Name, "danger", fmt.Sprintf("Disk %s %.0f%%", n.Name, *n.DiskPct), "Di atas ambang 90%")
		}
	}
	return out, nil
}
