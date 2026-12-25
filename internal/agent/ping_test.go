package agent

import (
	"testing"
	"time"
)

func TestParsePing(t *testing.T) {
	for _, c := range []struct {
		out string
		ms  int
		via string
		ok  bool
	}{
		{"pong from tokyo (100.1.2.3) via 203.0.113.7:41641 in 72ms\n", 72, "direct", true},
		{"pong from tokyo (100.1.2.3) via DERP(tok) in 1.5s\n", 1500, "derp", true},
		{"pong from tokyo (100.1.2.3) via peer-relay(203.0.113.7:4:vni:7) in 9.6ms\n", 10, "peer", true},
		{"ping \"100.1.2.3\" timed out\nno reply\n", -1, "", false},
	} {
		ms, via, ok := parsePing(c.out)
		if ms != c.ms || via != c.via || ok != c.ok {
			t.Errorf("%q: got %d %q %v", c.out, ms, via, ok)
		}
	}
}

func TestPingerKeepsAndTakes(t *testing.T) {
	p := NewPinger("tailscale")
	if p.Take() != nil {
		t.Fatal("nothing was pinged")
	}
	now := time.Unix(1000, 0)
	for i := range keep + 5 {
		p.add("tokyo", i, "direct", now)
	}
	p.add("tokyo", -1, "", now)
	n := p.Take()
	got := n.Nodes["tokyo"]
	if n.At != 1000 || n.Step != 5 || len(got.MS) != keep || got.MS[keep-1] != -1 || got.Via != "direct" {
		t.Fatalf("%+v %+v", n, got)
	}
	if p.Take() != nil {
		t.Fatal("taken twice")
	}
}

func TestDevicesGoByTheirTailnetName(t *testing.T) {
	status := []byte(`{"Self":{"HostName":"vps","DNSName":"vps.tail.ts.net.","OS":"linux"},"Peer":{
		"a":{"HostName":"Aditya’s MacBook Pro","DNSName":"macbook-pro-m1.tail.ts.net.","OS":"macOS","TailscaleIPs":["100.64.0.2"],"Online":true}}}`)
	nodes, err := parseStatus(status)
	if err != nil || len(nodes) != 2 || nodes[0].Name != "vps" || nodes[0].Host != "" || nodes[1].Name != "macbook-pro-m1" || nodes[1].Host != "Aditya’s MacBook Pro" {
		t.Fatalf("nodes %+v %v", nodes, err)
	}
	targets, err := parseTargets(status)
	if err != nil || len(targets) != 1 || targets[0].Name != "macbook-pro-m1" {
		t.Fatalf("targets %+v %v", targets, err)
	}
}
