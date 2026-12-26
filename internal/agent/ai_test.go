package agent

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestNineRouterStaysOnThisMachine(t *testing.T) {
	for _, u := range []string{"https://9router.example.com", "http://10.0.0.1:20128", "ftp://localhost", ""} {
		if (NineRouter{URL: u, Token: "x"}).Validate() == nil {
			t.Errorf("accepted %q", u)
		}
	}
	if err := (NineRouter{URL: "http://127.0.0.1:20128", Token: "x"}).Validate(); err != nil {
		t.Error(err)
	}
}

func TestNineRouterSendsTotalsOnly(t *testing.T) {
	now := time.Date(2027, 1, 10, 12, 0, 0, 0, time.UTC)
	var chart []bucket
	for i := range aiDays {
		chart = append(chart, bucket{Label: now.AddDate(0, 0, i+1-aiDays).Format("Jan 2"), Tokens: float64(i), Requests: 1, Cost: 0.5})
	}
	var paths []string
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.URL.Path)
		if r.Header.Get("x-9r-cli-token") != "secret-token" {
			w.WriteHeader(401)
			return
		}
		if r.URL.Path == "/api/usage/chart" {
			_ = json.NewEncoder(w).Encode(chart)
			return
		}
		_, _ = w.Write([]byte(`{"byModel":{"a (p)":{"rawModel":"a","provider":"p","requests":2,"promptTokens":5,"completionTokens":1},"b (p)":{"rawModel":"b","provider":"p","promptTokens":50}},
			"byApiKey":{"sk-leaked|a|p":{"keyName":"laptop"}},"byAccount":{"x (me@example.com)":{}},"recentRequests":[{"model":"a"}]}`))
	}))
	defer s.Close()

	r, err := (NineRouter{URL: s.URL, Token: "secret-token"}).read(context.Background(), now)
	if err != nil {
		t.Fatal(err)
	}
	if r.Days[0].Day != "2026-12-12" || r.Days[29].Day != "2027-01-10" || r.Days[29].Tokens != 29 {
		t.Errorf("days %v %v", r.Days[0], r.Days[29])
	}
	if len(r.Models) != 2 || r.Models[0].Model != "b" {
		t.Errorf("models %v", r.Models)
	}
	b, _ := json.Marshal(r)
	for _, secret := range []string{"sk-leaked", "laptop", "example.com", "secret-token"} {
		if strings.Contains(string(b), secret) {
			t.Errorf("sent %q", secret)
		}
	}
	if strings.Join(paths, " ") != "/api/usage/chart /api/usage/stats" {
		t.Errorf("called %v", paths)
	}
	if _, err := (NineRouter{URL: s.URL, Token: "wrong"}).read(context.Background(), now); err == nil || err.Error() != "9router: status 401" {
		t.Errorf("wrong token: %v", err)
	}
	if _, err := dated(chart, now.AddDate(0, 0, 9)); err == nil {
		t.Error("accepted dates that do not match")
	}
}
