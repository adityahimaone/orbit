package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
)

// AIDay is one day of 9Router traffic. Cost is 9Router's estimate at API list prices.
type AIDay struct {
	Day      string  `json:"day"`
	Requests int64   `json:"requests"`
	Tokens   int64   `json:"tokens"`
	Cost     float64 `json:"cost"`
}

// AIModel is the traffic of one model at one provider over the same days.
type AIModel struct {
	Model    string  `json:"model"`
	Provider string  `json:"provider"`
	Requests int64   `json:"requests"`
	Input    int64   `json:"input"`
	Output   int64   `json:"output"`
	Cost     float64 `json:"cost"`
}

// AIReport is everything the agent says about 9Router: totals only. No prompt, request log,
// account name or key is read into it.
type AIReport struct {
	CollectedAt string    `json:"collected_at,omitempty"`
	Days        []AIDay   `json:"days,omitempty"`
	Models      []AIModel `json:"models,omitempty"`
	Error       string    `json:"error,omitempty"`
}

const (
	aiDays   = 30
	aiModels = 20
)

// NineRouter reads the usage that 9Router has already stored. It calls only the two paths that
// read its own database. It never calls /api/usage/<connection>, which would ask the providers
// with the subscription sign-ins.
type NineRouter struct{ URL, Token string }

// Validate keeps the token on this machine: it also opens 9Router's shutdown and database export.
func (n NineRouter) Validate() error {
	u, err := url.Parse(n.URL)
	if err != nil || u.Scheme != "http" && u.Scheme != "https" {
		return errors.New("ORBIT_9ROUTER_URL is not a URL")
	}
	if ip := net.ParseIP(u.Hostname()); u.Hostname() != "localhost" && (ip == nil || !ip.IsLoopback()) {
		return errors.New("ORBIT_9ROUTER_URL must point at this machine")
	}
	if n.Token == "" {
		return errors.New("set ORBIT_9ROUTER_TOKEN")
	}
	return nil
}

func (n NineRouter) get(ctx context.Context, path string, into any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimSuffix(n.URL, "/")+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("x-9r-cli-token", n.Token)
	res, err := client.Do(req)
	if err != nil {
		return errors.New("9router unreachable")
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("9router: status %d", res.StatusCode)
	}
	// Never quote the answer in an error: the statistics hold API keys as object keys.
	if json.NewDecoder(io.LimitReader(res.Body, 16<<20)).Decode(into) != nil {
		return errors.New("9router: unexpected answer")
	}
	return nil
}

type bucket struct {
	Label    string  `json:"label"`
	Tokens   float64 `json:"tokens"`
	Cost     float64 `json:"cost"`
	Requests float64 `json:"requests"`
}

// dated gives each bucket its date. 9Router labels them "Dec 5", without a year, in its own
// time zone, so the labels are matched against the dates around now.
func dated(buckets []bucket, now time.Time) ([]AIDay, error) {
	if len(buckets) != aiDays {
		return nil, errors.New("9router: unexpected number of days")
	}
	for _, shift := range []int{0, -1, 1} {
		last := now.AddDate(0, 0, shift)
		first := last.AddDate(0, 0, 1-aiDays)
		if first.Format("Jan 2") != buckets[0].Label || last.Format("Jan 2") != buckets[aiDays-1].Label {
			continue
		}
		out := make([]AIDay, aiDays)
		for i, b := range buckets {
			out[i] = AIDay{Day: first.AddDate(0, 0, i).Format(time.DateOnly), Requests: int64(b.Requests), Tokens: int64(b.Tokens), Cost: b.Cost}
		}
		return out, nil
	}
	return nil, errors.New("9router: the dates do not match this machine's clock")
}

func (n NineRouter) read(ctx context.Context, now time.Time) (AIReport, error) {
	var buckets []bucket
	if err := n.get(ctx, "/api/usage/chart?period=30d", &buckets); err != nil {
		return AIReport{}, err
	}
	days, err := dated(buckets, now)
	if err != nil {
		return AIReport{}, err
	}
	// Only byModel is decoded. byApiKey, byAccount and the recent requests are thrown away here.
	var stats struct {
		ByModel map[string]struct {
			Requests         float64 `json:"requests"`
			PromptTokens     float64 `json:"promptTokens"`
			CompletionTokens float64 `json:"completionTokens"`
			Cost             float64 `json:"cost"`
			RawModel         string  `json:"rawModel"`
			Provider         string  `json:"provider"`
		} `json:"byModel"`
	}
	if err := n.get(ctx, "/api/usage/stats?period=30d", &stats); err != nil {
		return AIReport{}, err
	}
	models := make([]AIModel, 0, len(stats.ByModel))
	for _, m := range stats.ByModel {
		models = append(models, AIModel{Model: clip(m.RawModel), Provider: clip(m.Provider), Requests: int64(m.Requests), Input: int64(m.PromptTokens), Output: int64(m.CompletionTokens), Cost: m.Cost})
	}
	slices.SortFunc(models, func(a, b AIModel) int {
		if d := (b.Input + b.Output) - (a.Input + a.Output); d != 0 {
			if d > 0 {
				return 1
			}
			return -1
		}
		return strings.Compare(a.Model+a.Provider, b.Model+b.Provider)
	})
	return AIReport{Days: days, Models: models[:min(len(models), aiModels)]}, nil
}

func clip(s string) string {
	if r := []rune(s); len(r) > 80 {
		return string(r[:80])
	}
	return s
}

// Report asks 9Router. A failure is reported, never filled with old numbers.
func (n NineRouter) Report(ctx context.Context) AIReport {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	now := time.Now()
	r, err := n.read(ctx, now)
	if err != nil {
		return AIReport{Error: err.Error()}
	}
	r.CollectedAt = now.UTC().Format(time.RFC3339Nano)
	return r
}
