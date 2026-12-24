package cloudflare

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/adityahimaone/orbit/internal/module"
)

type fake struct{ state string }

func (f fake) Get(_ context.Context, p module.Poller) (module.State, error) {
	f2 := demoAccount
	if p.Source == "uptime" {
		f2 = demoHosts
	}
	v, _, _ := f2(context.Background())
	b, _ := json.Marshal(v)
	return module.State{Source: p.Source, State: f.state, Payload: b, OkAt: time.Now().Unix()}, nil
}

func TestCertificateWarningOnlyFromLiveData(t *testing.T) {
	m := New(Options{Demo: true}, fake{"live"})
	items, err := m.Attention(context.Background(), fake{"live"})
	if err != nil || len(items) != 1 || items[0].Key != "cloudflare:cert:app.example.com" {
		t.Fatal(items, err)
	}
	v, _ := m.view(context.Background(), fake{"stale"})
	if v.Account != nil || len(v.Hosts) != 0 {
		t.Fatal("stale data shown as current")
	}
}
