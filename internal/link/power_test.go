package link

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestPowerConfig(t *testing.T) {
	ok := PowerTarget{ID: "pc", Device: "windows", On: []string{"/bin/true"}}
	if err := checkPower([]PowerTarget{ok}); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []PowerTarget{
		{ID: "PC", Device: "windows", On: ok.On},
		{ID: "pc", On: ok.On},
		{ID: "pc", Device: "windows"},
		{ID: "pc", Device: "windows", On: []string{"pc-on"}},
		{ID: "pc", Device: "fast8-laptop", On: ok.On},
	} {
		if checkPower([]PowerTarget{bad}) == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
	if checkPower([]PowerTarget{ok, ok}) == nil {
		t.Error("accepted the same id twice")
	}
}

func TestPowerRunsOnlyNamedCommands(t *testing.T) {
	if _, err := os.Stat("/bin/sh"); err != nil {
		t.Skip("needs sh")
	}
	t.Setenv("ORBIT_AGENT_TOKEN", "secret")
	gate := t.TempDir() + "/go"
	p := NewPlugs([]PowerTarget{{ID: "pc", Device: "windows",
		On:   []string{"/bin/sh", "-c", `while [ ! -f ` + gate + ` ]; do sleep 0.05; done; echo "up $ORBIT_AGENT_TOKEN"`},
		Live: []string{"/bin/echo", `{"switch": true, "power_w": 2.5}`},
	}}, nil)
	ctx := context.Background()
	for _, c := range [][2]string{{"pc", "cut"}, {"pc", "rm"}, {"tv", "on"}, {"tv", "status"}} {
		if _, err := p.Do(ctx, c[0], c[1]); err != errNoTarget {
			t.Errorf("%v: %v", c, err)
		}
	}
	if _, err := p.Do(ctx, "pc", "on"); err != nil {
		t.Fatal(err)
	}
	if _, err := p.Do(ctx, "pc", "on"); err != errPowerBusy {
		t.Fatalf("a second action: %v", err)
	}
	b, _ := p.Do(ctx, "pc", "status")
	if !strings.Contains(string(b), `"busy":"on"`) || !strings.Contains(string(b), `"power_w":2.5`) {
		t.Fatalf("%s", b)
	}
	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	p.Wait()
	b, _ = p.Do(ctx, "pc", "status")
	var s struct {
		Busy string
		Last powerResult
	}
	if err := json.Unmarshal(b, &s); err != nil || s.Busy != "" || !s.Last.OK || s.Last.Output != "up" {
		t.Fatalf("%s", b)
	}
	offer, _ := json.Marshal(p.Offer())
	if strings.Contains(string(offer), "/bin") {
		t.Fatalf("the offer names a command: %s", offer)
	}
}
