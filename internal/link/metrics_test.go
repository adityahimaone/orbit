package link

import (
	"context"
	"testing"
)

func TestParseLinux(t *testing.T) {
	r := parseLinux(`cpu  100 0 100 800 0 0 0 0 0 0
cpu  150 0 150 900 0 0 0 0 0 0
MemTotal:       1000 kB
MemAvailable:    250 kB
load 0.42 0.30 0.20 1/100 42
up 3600.55 7000.00
disk /dev/root 1000 600 200 75% /
`)
	if *r.CPU != 50 || *r.Mem != 75 || *r.Disk != 75 || r.Load != "0.42" || r.Uptime != 3600 || r.MemTotal != 1024000 || r.DiskTotal != 1024000 {
		t.Fatalf("%+v cpu %v mem %v disk %v", r, *r.CPU, *r.Mem, *r.Disk)
	}
	if empty := parseLinux("nonsense\n"); empty.CPU != nil || empty.Mem != nil || empty.Disk != nil {
		t.Fatalf("%+v", empty)
	}
}

func TestParseGPU(t *testing.T) {
	g := parseGPU("37, 54, 2048, 12282\n")
	if g == nil || g.Util != 37 || g.Temp != 54 || g.MemUsed != 2048<<20 {
		t.Fatalf("%+v", g)
	}
	if parseGPU("") != nil {
		t.Fatal("made up a GPU")
	}
}

func TestReadThisComputer(t *testing.T) {
	all := NewMetrics(nil, nil).Read(context.Background())
	if len(all) != 1 || all[0].Host == "" || all[0].Mem == nil || all[0].Disk == nil {
		t.Fatalf("%+v", all)
	}
}
