package link

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestReviewDeskAnswersOnlyOrbitWithATicket(t *testing.T) {
	const origin, addr = "https://orbit.test", "127.0.0.1:5"
	d := &reviewDesk{held: []peeked{{ticket: "good", body: []byte(`{"diff":"x"}`), until: time.Now().Add(time.Minute)}, {ticket: "old", body: []byte(`{}`), until: time.Now().Add(-time.Second)}}}
	for _, c := range []struct {
		name, method, host, origin, ticket string
		want                               int
	}{
		{"read", "GET", addr, origin, "good", 200},
		{"preflight", "OPTIONS", addr, origin, "", 204},
		{"no ticket", "GET", addr, origin, "", 404},
		{"expired", "GET", addr, origin, "old", 404},
		{"other page", "GET", addr, "https://evil.test", "good", 403},
		{"no origin", "GET", addr, "", "good", 403},
		{"rebound name", "GET", "evil.test:5", origin, "good", 403},
		{"write", "POST", addr, origin, "good", 405},
	} {
		req := httptest.NewRequest(c.method, "http://"+c.host+"/review", http.NoBody)
		if c.origin != "" {
			req.Header.Set("Origin", c.origin)
		}
		if c.ticket != "" {
			req.Header.Set("Authorization", "Bearer "+c.ticket)
		}
		w := httptest.NewRecorder()
		d.handler(origin, addr).ServeHTTP(w, req)
		if w.Code != c.want {
			t.Errorf("%s: %d, want %d", c.name, w.Code, c.want)
		}
		if w.Code == http.StatusForbidden && w.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Errorf("%s: a stranger got CORS headers", c.name)
		}
	}
}
