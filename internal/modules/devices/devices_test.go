package devices

import (
	"context"
	"testing"

	"github.com/adityahimaone/orbit/internal/module"
)

func TestTailmonOmittedMetrics(t *testing.T) {
	nodes, _, err := parseTailmon([]byte(`{"collected_at":"2026-12-24T07:00:00Z","devices":[
		{"hostname":"ok","online":true,"spec_status":"ok","mem_total":100,"disk":[{"target":"/","total":100,"used":0}]},
		{"hostname":"off","online":false,"spec_status":"unavailable","mem_total":100,"mem_used":50}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if ok := nodes[0]; ok.MemPct == nil || *ok.MemPct != 0 || ok.DiskPct == nil || *ok.DiskPct != 0 || ok.LoadAvg != nil {
		t.Fatalf("ok node: %+v", ok)
	}
	if off := nodes[1]; off.MemPct != nil || off.DiskPct != nil {
		t.Fatalf("unknown must stay nil: %+v", off)
	}
}

type staleSources struct{ payload []byte }

func (s staleSources) Get(_ context.Context, p module.Poller) (module.State, error) {
	return module.State{Source: p.Source, State: "stale", Payload: s.payload}, nil
}

func TestStaleSourceHidesMetrics(t *testing.T) {
	src := staleSources{[]byte(`[{"name":"a","online":true,"disk_pct":95}]`)}
	v, err := New(Options{Demo: true}, src).view(context.Background(), src)
	if err != nil {
		t.Fatal(err)
	}
	if n := v.Nodes[0]; n.Online != nil || n.DiskPct != nil {
		t.Fatalf("stale values shown: %+v", n)
	}
}
