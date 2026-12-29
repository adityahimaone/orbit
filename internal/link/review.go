package link

// The changes of an office card are read in Orbit's own page, straight from this computer:
// the browser here asks a port that only this computer reaches. Nothing of them is sent to Orbit.

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

const (
	peekFor  = 5 * time.Minute
	peekKept = 8
	peekLog  = 200 * 1024
)

type peeked struct {
	ticket string
	body   []byte
	until  time.Time
}

// desk holds what was asked to be read, and the server that hands it to the browser.
type reviewDesk struct {
	mu     sync.Mutex
	server *http.Server
	addr   string
	held   []peeked
}

// peek puts the changes and the log of a card behind a ticket. Orbit gets the port and the
// ticket, which are of no use away from this computer.
func (r *Runner) peek(ctx context.Context, w Workspace, card string) (map[string]any, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if r.Origin == "" {
		return nil, &Error{Code: "not_shared"}
	}
	var diff string
	if t, ok := r.trees.load(w.ID, card); ok {
		var err error
		if diff, err = r.trees.diff(ctx, t); err != nil {
			return nil, &Error{Code: "server_failed"}
		}
	}
	kept := tailFile(r.localLog(w.ID, Spec{Card: card}), peekLog)
	if diff == "" && kept == "" {
		return nil, &Error{Code: "nothing_to_open"}
	}
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return nil, &Error{Code: "server_failed"}
	}
	port, err := r.desk.put(r.Origin, peeked{ticket: hex.EncodeToString(b), body: raw(map[string]any{"diff": diff, "log": kept}), until: time.Now().Add(peekFor)})
	if err != nil {
		return nil, &Error{Code: "server_failed"}
	}
	return map[string]any{"port": port, "ticket": hex.EncodeToString(b)}, nil
}

func tailFile(name string, max int64) string {
	f, err := os.Open(name)
	if err != nil {
		return ""
	}
	defer f.Close()
	if size, err := f.Seek(0, io.SeekEnd); err == nil && size > max {
		_, _ = f.Seek(size-max, io.SeekStart)
	} else {
		_, _ = f.Seek(0, io.SeekStart)
	}
	b, _ := io.ReadAll(io.LimitReader(f, max))
	return strings.ToValidUTF8(string(b), "")
}

func (d *reviewDesk) put(origin string, p peeked) (int, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.server == nil {
		l, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			return 0, err
		}
		d.addr = l.Addr().String()
		d.server = &http.Server{Handler: d.handler(origin, d.addr), ReadHeaderTimeout: 5 * time.Second, WriteTimeout: time.Minute, MaxHeaderBytes: 8 * 1024}
		go func(s *http.Server) { _ = s.Serve(l) }(d.server)
	}
	d.drop()
	if len(d.held) >= peekKept {
		d.held = d.held[1:]
	}
	d.held = append(d.held, p)
	time.AfterFunc(peekFor+time.Second, func() {
		d.mu.Lock()
		defer d.mu.Unlock()
		d.drop()
	})
	_, port, err := net.SplitHostPort(d.addr)
	if err != nil {
		return 0, err
	}
	return net.LookupPort("tcp", port)
}

// drop forgets what has expired. The lock is held.
func (d *reviewDesk) drop() {
	now, kept := time.Now(), d.held[:0]
	for _, p := range d.held {
		if now.Before(p.until) {
			kept = append(kept, p)
		}
	}
	clear(d.held[len(kept):])
	d.held = kept
}

// handler answers only Orbit's own page on this computer, and only with a ticket. The Host is
// checked so that a name which someone points at 127.0.0.1 gets nothing.
func (d *reviewDesk) handler(origin, addr string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.Host != addr || req.Header.Get("Origin") != origin || req.URL.Path != "/review" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", origin)
		h.Set("Vary", "Origin")
		h.Set("Cache-Control", "no-store")
		if req.Method == http.MethodOptions {
			h.Set("Access-Control-Allow-Methods", "GET")
			h.Set("Access-Control-Allow-Headers", "Authorization")
			h.Set("Access-Control-Allow-Private-Network", "true")
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if req.Method != http.MethodGet {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		ticket, ok := strings.CutPrefix(req.Header.Get("Authorization"), "Bearer ")
		var body []byte
		d.mu.Lock()
		d.drop()
		for _, p := range d.held {
			if ok && subtle.ConstantTimeCompare([]byte(p.ticket), []byte(ticket)) == 1 {
				body = p.body
			}
		}
		d.mu.Unlock()
		if body == nil {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		h.Set("Content-Type", "application/json")
		_, _ = w.Write(body)
	})
}

func (d *reviewDesk) close() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.server != nil {
		_ = d.server.Close()
		d.server, d.held = nil, nil
	}
}
