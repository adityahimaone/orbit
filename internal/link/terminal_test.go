//go:build !windows

package link

import (
	"context"
	"encoding/base64"
	"os"
	"strings"
	"testing"
	"time"
)

func TestTerminalConfig(t *testing.T) {
	ok := Terminal{ID: "tokyo", Device: "tokyo", SSH: "orbit@tokyo"}
	if err := checkTerminals([]Terminal{ok}); err != nil {
		t.Fatal(err)
	}
	for _, ssh := range []string{"", "-oProxyCommand=x", "a b", "host;rm", "git@dev.fast-8.com"} {
		if checkTerminals([]Terminal{{ID: "x", Device: "x", SSH: ssh}}) == nil {
			t.Errorf("accepted %q", ssh)
		}
	}
}

func TestTerminal(t *testing.T) {
	// Stands in for ssh: prints its arguments and what is typed.
	fake := t.TempDir() + "/ssh"
	script := "#!/bin/sh\necho \"args $* token=$ORBIT_AGENT_TOKEN\"\nwhile read line; do echo \"got $line\"; done\n"
	if err := os.WriteFile(fake, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ORBIT_AGENT_TOKEN", "secret")
	s := NewShells([]Terminal{{ID: "a", Device: "a", SSH: "host-a"}}, nil)
	s.ssh = fake
	type msg struct {
		data   string
		closed bool
	}
	open := func(id, target string) chan msg {
		c := make(chan msg, 100)
		s.Open(context.Background(), id, target, 80, 24, func(d string, closed bool) { c <- msg{d, closed} })
		return c
	}
	until := func(c chan msg, want string) {
		t.Helper()
		all := ""
		for {
			select {
			case m := <-c:
				if m.closed {
					all += m.data
				} else {
					b, _ := base64.StdEncoding.DecodeString(m.data)
					all += string(b)
				}
				if strings.Contains(all, want) {
					return
				}
				if m.closed {
					t.Fatalf("closed before %q: %q", want, all)
				}
			case <-time.After(5 * time.Second):
				t.Fatalf("no %q in %q", want, all)
			}
		}
	}
	until(open("x", "nope"), "no such terminal")
	one := open("one", "a")
	until(one, "-- host-a token=\r\n")
	s.Input("one", base64.StdEncoding.EncodeToString([]byte("hi\n")))
	until(one, "got hi")
	two := open("two", "a")
	until(open("three", "a"), "too many")
	s.Close("one")
	s.Close("two")
	for _, c := range []chan msg{one, two} {
		for m := range c {
			if m.closed {
				break
			}
		}
	}
	s.idle = 100 * time.Millisecond
	until(open("four", "a"), "idle")
}
