// Package agent reads the devices this host can see and pushes them to Orbit. It is
// read only towards Tailscale and Tailmon, and it listens on no port.
package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os/exec"
	"strings"
	"time"
)

type Disk struct {
	Target string `json:"target"`
	Total  uint64 `json:"total"`
	Used   uint64 `json:"used"`
}

// Node is one device. Unknown values stay nil: the UI shows "—", never 0.
type Node struct {
	Name      string   `json:"name"`           // the name in the tailnet
	Host      string   `json:"host,omitempty"` // the computer's own name, when it is another
	OS        string   `json:"os"`
	Online    *bool    `json:"online"`
	LastSeen  string   `json:"last_seen,omitempty"`
	KeyExpiry string   `json:"key_expiry,omitempty"`
	LoadAvg   *string  `json:"load_avg"`
	MemPct    *float64 `json:"mem_pct"`
	DiskPct   *float64 `json:"disk_pct"`
	Self      bool     `json:"self"` // the host the agent runs on
	Spec      *Spec    `json:"spec,omitempty"`
	Relay     string   `json:"relay,omitempty"`
	Exit      bool     `json:"exit,omitempty"` // offers to be an exit node
}

// Spec is the hardware of a device, as far as somebody could tell.
type Spec struct {
	CPU       string `json:"cpu,omitempty"`
	Cores     int    `json:"cores,omitempty"`
	MemTotal  uint64 `json:"mem_total,omitempty"`
	DiskTotal uint64 `json:"disk_total,omitempty"`
	OS        string `json:"os,omitempty"`
}

type peer struct {
	HostName, DNSName, OS, LastSeen, KeyExpiry string
	Online, ExitNodeOption                     bool
}

// tailnetName is the name the tailnet shows, the first label of the DNS name. A computer's own
// name can hold spaces and quotes, or be the same on two of them.
func tailnetName(dnsName, hostName string) string {
	if label, _, _ := strings.Cut(dnsName, "."); label != "" {
		return label
	}
	return hostName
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
		name, host := tailnetName(p.DNSName, p.HostName), ""
		if !strings.EqualFold(name, p.HostName) {
			host = p.HostName
		}
		out = append(out, Node{Name: name, Host: host, OS: p.OS, Online: &on, LastSeen: p.LastSeen, KeyExpiry: p.KeyExpiry, Self: self, Exit: p.ExitNodeOption})
	}
	add(s.Self, true)
	for _, p := range s.Peer {
		add(p, false)
	}
	return out, nil
}

func TailscaleStatus(bin string) func(context.Context) (any, time.Time, error) {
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
			CPUModel   string `json:"cpu_model"`
			CPUCores   int    `json:"cpu_cores"`
			OSVersion  string `json:"os_version"`
			Relay      string `json:"relay"`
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
		n.Relay = d.Relay
		if d.SpecStatus == "ok" {
			spec := Spec{CPU: d.CPUModel, Cores: d.CPUCores, MemTotal: d.MemTotal, OS: d.OSVersion}
			for _, k := range d.Disk {
				spec.DiskTotal = max(spec.DiskTotal, k.Total) // the largest; mounts often repeat one disk
			}
			if spec != (Spec{}) {
				n.Spec = &spec
			}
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

func Tailmon(url, token string) func(context.Context) (any, time.Time, error) {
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
