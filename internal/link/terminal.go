//go:build !windows

package link

// Terminals: the owner types in Orbit, this computer runs ssh to a host named in link.json.
// Orbit sends the id of a terminal and keystrokes, never a command or a host.

import (
	"context"
	"encoding/base64"
	"os"
	"os/exec"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/creack/pty"
)

type shell struct {
	cancel context.CancelFunc
	pty    *os.File
	mu     sync.Mutex
	typed  time.Time
}

// Shells runs the terminal sessions.
type Shells struct {
	list []Terminal
	drop []string
	// ssh is the program to run, changed by tests.
	ssh  string
	idle time.Duration
	mu   sync.Mutex
	open map[string]*shell
}

func NewShells(list []Terminal, drop []string) *Shells {
	return &Shells{list: list, drop: drop, ssh: "ssh", idle: terminalIdle, open: map[string]*shell{}}
}

// Offer is what Orbit learns: ids and device names, not hosts.
func (s *Shells) Offer() []map[string]any {
	list := []map[string]any{}
	for _, t := range s.list {
		list = append(list, map[string]any{"id": t.ID, "device": t.Device})
	}
	return list
}

// Open starts a session. send gets the output, and once, at the end, closed=true with why.
func (s *Shells) Open(ctx context.Context, id, target string, cols, rows int, send func(data string, closed bool)) {
	i := slices.IndexFunc(s.list, func(t Terminal) bool { return t.ID == target })
	s.mu.Lock()
	defer s.mu.Unlock()
	if i < 0 || s.open[id] != nil {
		send("this computer has no such terminal", true)
		return
	}
	if len(s.open) >= maxSessions {
		send("too many terminals are open", true)
		return
	}
	work, cancel := context.WithCancel(ctx)
	// The host comes from link.json. "--" keeps it from being read as an option.
	cmd := exec.CommandContext(work, s.ssh, "-tt", "-o", "StrictHostKeyChecking=yes", "-o", "BatchMode=yes",
		"-o", "ForwardAgent=no", "-o", "ClearAllForwardings=yes", "-o", "ServerAliveInterval=30", "--", s.list[i].SSH)
	cmd.Env = append(slices.DeleteFunc(os.Environ(), func(kv string) bool {
		name, _, _ := strings.Cut(kv, "=")
		return name == "TERM" || strings.HasPrefix(name, "ORBIT_") || strings.HasPrefix(name, "CF_ACCESS_") || slices.Contains(s.drop, name)
	}), "TERM=xterm-256color")
	f, err := pty.StartWithSize(cmd, size(cols, rows))
	if err != nil {
		cancel()
		send("ssh did not start", true)
		return
	}
	x := &shell{cancel: cancel, pty: f, typed: time.Now()}
	s.open[id] = x
	chunks := make(chan []byte, 16)
	go func() {
		defer close(chunks)
		for {
			b := make([]byte, 8<<10)
			n, err := f.Read(b)
			if n > 0 {
				select {
				case chunks <- b[:n]:
				case <-work.Done():
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()
	go func() {
		why := ""
		check := time.NewTicker(min(s.idle, 10*time.Second))
		defer check.Stop()
	loop:
		for {
			select {
			case b, ok := <-chunks:
				if !ok {
					break loop
				}
				// What arrives within a moment goes in one message: each one is counted.
				time.Sleep(30 * time.Millisecond)
				for more := true; more && len(b) < 32<<10; {
					select {
					case next, ok := <-chunks:
						more = ok
						b = append(b, next...)
					default:
						more = false
					}
				}
				send(base64.StdEncoding.EncodeToString(b), false)
			case <-check.C:
				x.mu.Lock()
				quiet := time.Since(x.typed)
				x.mu.Unlock()
				if quiet >= s.idle {
					why = "closed after being idle"
					break loop
				}
			case <-work.Done():
				break loop
			}
		}
		cancel()
		_ = f.Close()
		_ = cmd.Wait()
		s.mu.Lock()
		delete(s.open, id)
		s.mu.Unlock()
		send(why, true)
	}()
}

func size(cols, rows int) *pty.Winsize {
	clamp := func(v, def int) uint16 {
		if v < 2 || v > 500 {
			return uint16(def)
		}
		return uint16(v)
	}
	return &pty.Winsize{Cols: clamp(cols, 80), Rows: clamp(rows, 24)}
}

func (s *Shells) find(id string) *shell {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.open[id]
}

// Input types into a session. data is base64.
func (s *Shells) Input(id, data string) {
	b, err := base64.StdEncoding.DecodeString(data)
	if x := s.find(id); x != nil && err == nil && len(b) <= 64<<10 {
		x.mu.Lock()
		x.typed = time.Now()
		x.mu.Unlock()
		_, _ = x.pty.Write(b)
	}
}

func (s *Shells) Resize(id string, cols, rows int) {
	if x := s.find(id); x != nil {
		_ = pty.Setsize(x.pty, size(cols, rows))
	}
}

func (s *Shells) Close(id string) {
	if x := s.find(id); x != nil {
		x.cancel()
	}
}
