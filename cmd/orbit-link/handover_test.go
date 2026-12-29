package main

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/adityahimaone/orbit/internal/link"
)

func TestHandover(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	from := kept{link.OrbitURL: "https://orbit.example.com", link.AccessID: "an-id", link.AccessSecret: "a-secret"}
	made, err := pack(from, now)
	if err != nil {
		t.Fatal(err)
	}
	m := made.(map[string]any)
	file, shown := m["file"].(string), m["code"].(string)
	for _, s := range []string{"orbit.example.com", "an-id", "a-secret", shown, strings.ReplaceAll(shown, "-", "")} {
		if strings.Contains(file, s) {
			t.Fatalf("the file says %q", s)
		}
	}
	fails := func(file, typed string, at time.Time, want string) {
		t.Helper()
		v, err := unpack(file, typed, at)
		if e, ok := err.(*link.Error); !ok || e.Code != want || v != (deskArgs{}) {
			t.Fatalf("%v %v, want %s", v, err, want)
		}
	}
	v, err := unpack(file, strings.ToLower(strings.ReplaceAll(shown, "-", " ")), now.Add(time.Minute))
	if err != nil || v != (deskArgs{URL: "https://orbit.example.com", ID: "an-id", Secret: "a-secret"}) {
		t.Fatal(v, err)
	}
	other := "2" + shown[1:]
	if other == shown {
		other = "3" + shown[1:]
	}
	fails(file, other, now, "wrong_code")
	fails(file, shown[:8], now, "wrong_code")
	fails(file, "", now, "wrong_code")
	fails(file, shown, now.Add(codeLasts+time.Second), "too_late")
	fails(file, shown, now.Add(-codeSkew-time.Second), "too_late")
	fails("{}", shown, now, "bad_setup_file")
	fails("hello", shown, now, "bad_setup_file")
	// A file that was changed on the way does not open.
	var h handover
	if err := json.Unmarshal([]byte(file), &h); err != nil {
		t.Fatal(err)
	}
	h.Data[3] ^= 1
	b, _ := json.Marshal(h)
	fails(string(b), shown, now, "wrong_code")

	delete(from, link.AccessSecret)
	if _, err := pack(from, now); err == nil || err.(*link.Error).Code != "missing_value" {
		t.Fatal(err)
	}
}
