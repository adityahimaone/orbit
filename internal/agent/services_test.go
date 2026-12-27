package agent

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func fake(answers map[string]string) show {
	return func(_ context.Context, properties string, units []string) ([]byte, error) {
		return []byte(answers[strings.Split(properties, ",")[len(strings.Split(properties, ","))-1]]), nil
	}
}

func TestServices(t *testing.T) {
	run := fake(map[string]string{
		"MemoryCurrent": "LoadState=loaded\nActiveState=active\nSubState=running\nActiveEnterTimestamp=Thu 2026-12-24 03:00:00 UTC\nNRestarts=2\nCPUUsageNSec=9000000000\nTasksCurrent=7\nIPIngressBytes=[not set]\nIPEgressBytes=18446744073709551615\nMemoryCurrent=52428800\n\n" +
			"LoadState=not-found\nActiveState=inactive\nSubState=dead\nActiveEnterTimestamp=\nNRestarts=0\nMemoryCurrent=[not set]\n",
		"NextElapseUSecRealtime": "LoadState=loaded\nActiveState=active\nLastTriggerUSec=Sat 2026-12-19 20:00:00 UTC\nNextElapseUSecRealtime=n/a\n",
		"Result":                 "Result=exit-code\n",
	})
	r, err := services(context.Background(), run, []string{"caddy", "gone"}, []string{"vps-backup"})
	if err != nil {
		t.Fatal(err)
	}
	if u := r.Units[0]; u.Name != "caddy" || u.Active != "active" || *u.Since != 1798081200 || *u.Restarts != 2 || *u.Memory != 52428800 {
		t.Fatalf("unit: %+v", u)
	}
	if u := r.Units[0]; *u.CPU != 9000000000 || *u.Tasks != 7 || u.NetIn != nil || u.NetOut != nil {
		t.Fatalf("counters: %+v", u)
	}
	if u := r.Units[1]; u.Active != "not-found" || u.Since != nil || u.Memory != nil {
		t.Fatalf("missing unit: %+v", u)
	}
	if x := r.Timers[0]; x.Result != "exit-code" || *x.Last != 1797710400 || x.Next != nil {
		t.Fatalf("timer: %+v", x)
	}
}

func TestServicesNeverMixesUnits(t *testing.T) {
	run := fake(map[string]string{"MemoryCurrent": "ActiveState=active\n"})
	if _, err := services(context.Background(), run, []string{"a", "b"}, nil); err == nil {
		t.Fatal("accepted one answer for two units")
	}
}

func TestEmptyReportKeepsItsLists(t *testing.T) {
	r, err := services(context.Background(), fake(nil), nil, nil)
	b, _ := json.Marshal(r)
	if err != nil || string(b) != `{"units":[],"timers":[]}` {
		t.Fatalf("%s %v", b, err)
	}
}

func TestUnitList(t *testing.T) {
	got, err := UnitList("caddy.service, vps-backup.timer vps-idx")
	if err != nil || strings.Join(got, "|") != "caddy|vps-backup|vps-idx" {
		t.Fatalf("%v %v", got, err)
	}
	for _, bad := range []string{"--all", "a;b", "../x", strings.Repeat("x ", 41)} {
		if _, err := UnitList(bad); err == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
}
