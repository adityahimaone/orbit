package httpapi

import (
	"io"
	"net/http"
	"sync"
	"time"
)

// Hub tells open tabs that data changed. It never carries data itself.
type Hub struct {
	mu   sync.Mutex
	subs map[chan struct{}]bool
}

func NewHub() *Hub { return &Hub{subs: map[chan struct{}]bool{}} }

func (h *Hub) Publish() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.subs {
		select {
		case c <- struct{}{}:
		default:
		}
	}
}

func (h *Hub) subscribe() (chan struct{}, func()) {
	c := make(chan struct{}, 1)
	h.mu.Lock()
	h.subs[c] = true
	h.mu.Unlock()
	return c, func() {
		h.mu.Lock()
		delete(h.subs, c)
		h.mu.Unlock()
	}
}

func (s *Server) events(w http.ResponseWriter, r *http.Request) {
	rc := http.NewResponseController(w)
	ch, done := s.Hub.subscribe()
	defer done()
	w.Header().Set("Content-Type", "text/event-stream")
	io.WriteString(w, "retry: 5000\n\n")
	rc.Flush()
	beat := time.NewTicker(20 * time.Second)
	defer beat.Stop()
	for {
		msg := ": ping\n\n"
		select {
		case <-r.Context().Done():
			return
		case <-ch:
			msg = "data: changed\n\n"
		case <-beat.C:
		}
		// Stop streaming as soon as the session ends or locks.
		if s.Sessions.Check(r.Context(), s.token(r), false) != nil {
			return
		}
		if _, err := io.WriteString(w, msg); err != nil || rc.Flush() != nil {
			return
		}
	}
}
