package link

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"slices"
	"sync"
	"time"
)

const (
	idleLimit = 5 * time.Minute
	maxAtOnce = 8
)

// Pool starts servers when they are needed and ends them when they are idle.
type Pool struct {
	servers []Server
	stderr  io.Writer // nil drops what commands print, since it may contain private text
	slots   chan struct{}
	mu      sync.Mutex
	running map[string]*entry
}

type entry struct {
	mu    sync.Mutex // held while starting, so that two calls start one server
	s     session
	inUse int
	used  time.Time
}

func NewPool(servers []Server, stderr io.Writer) *Pool {
	p := &Pool{servers: servers, stderr: stderr, slots: make(chan struct{}, maxAtOnce), running: map[string]*entry{}}
	for _, s := range servers {
		p.running[s.Name] = &entry{}
	}
	return p
}

// Do is the only way in for Orbit. Every check of this computer happens here.
func (p *Pool) Do(ctx context.Context, name, hash, method string, params json.RawMessage) (json.RawMessage, error) {
	i := slices.IndexFunc(p.servers, func(s Server) bool { return s.Name == name })
	if i < 0 {
		return nil, &Error{Code: "not_shared"}
	}
	s := p.servers[i]
	if hash != s.Hash() {
		return nil, &Error{Code: "server_changed"}
	}
	switch method {
	case "tools/list":
	case "tools/call":
		var c struct {
			Name string `json:"name"`
		}
		if json.Unmarshal(params, &c) != nil || !s.Shares(c.Name) {
			return nil, &Error{Code: "not_shared"}
		}
	default:
		return nil, &Error{Code: "not_shared"}
	}
	select {
	case p.slots <- struct{}{}:
		defer func() { <-p.slots }()
	default:
		return nil, &Error{Code: "too_busy"}
	}
	res, err := p.ask(ctx, s, method, params)
	if errors.Is(err, errSession) {
		// Refused before it ran, so asking once more is safe. Nothing else is ever repeated.
		res, err = p.ask(ctx, s, method, params)
	}
	if err != nil {
		return nil, slow(ctx, err)
	}
	if method == "tools/list" {
		return share(s, res)
	}
	return res, nil
}

func (p *Pool) ask(ctx context.Context, s Server, method string, params json.RawMessage) (json.RawMessage, error) {
	e := p.running[s.Name]
	e.mu.Lock()
	if e.s == nil {
		var err error
		if s.Kind() == "command" {
			e.s, err = startChild(ctx, s, p.stderr)
		} else {
			e.s, err = startWeb(ctx, s)
		}
		if err != nil {
			e.s = nil
			e.mu.Unlock()
			return nil, err
		}
	}
	current := e.s
	e.inUse++
	e.mu.Unlock()

	res, err := current.request(ctx, method, params)

	e.mu.Lock()
	defer e.mu.Unlock()
	e.inUse--
	e.used = time.Now()
	var known *Error
	// A server that failed is started fresh next time. "refused" is a normal answer.
	if errors.As(err, &known) && known.Code != "refused" && known.Code != "no_answer" && e.s == current {
		e.s = nil
		go current.close()
	}
	return res, err
}

// share removes the tools that this computer keeps to itself.
func share(s Server, list json.RawMessage) (json.RawMessage, error) {
	var l struct {
		Tools      []json.RawMessage `json:"tools"`
		NextCursor string            `json:"nextCursor,omitempty"`
	}
	if json.Unmarshal(list, &l) != nil {
		return nil, errFailed
	}
	l.Tools = slices.DeleteFunc(l.Tools, func(t json.RawMessage) bool {
		var n struct {
			Name string `json:"name"`
		}
		return json.Unmarshal(t, &n) != nil || !s.Shares(n.Name)
	})
	if l.Tools == nil {
		l.Tools = []json.RawMessage{}
	}
	return raw(l), nil
}

// Tidy ends servers that nobody used for a while.
func (p *Pool) Tidy(now time.Time) {
	for _, e := range p.running {
		if !e.mu.TryLock() {
			continue
		}
		if e.s != nil && e.inUse == 0 && now.Sub(e.used) > idleLimit {
			go e.s.close()
			e.s = nil
		}
		e.mu.Unlock()
	}
}

// Close ends every server.
func (p *Pool) Close() {
	var wg sync.WaitGroup
	for _, e := range p.running {
		wg.Go(func() {
			e.mu.Lock()
			defer e.mu.Unlock()
			if e.s != nil {
				e.s.close()
				e.s = nil
			}
		})
	}
	wg.Wait()
}
