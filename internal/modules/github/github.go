// Package github reads repositories, open pull requests, Dependabot alerts and
// the latest workflow run, with a read-only fine-grained token.
package github

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"time"

	"github.com/adityahimaone/orbit/internal/module"
	"github.com/adityahimaone/orbit/internal/modules/fetch"
)

const api = "https://api.github.com"

type PR struct {
	Repo  string `json:"repo"`
	Title string `json:"title"`
	URL   string `json:"url"`
}

// Repo fields are nil when GitHub would not say (no permission or disabled).
type Repo struct {
	Name   string  `json:"name"`
	URL    string  `json:"url"`
	Alerts *int    `json:"alerts"` // open high or critical
	CI     *string `json:"ci"`     // conclusion of the last default-branch run
}

type Data struct {
	PRs   []PR   `json:"prs"`
	Repos []Repo `json:"repos"`
}

type Module struct {
	token   string
	pollers []module.Poller
	src     module.Sources
}

func New(token string, demo bool, src module.Sources) *Module {
	m := &Module{token: token, src: src}
	f := m.load
	if demo {
		f = demoData
	}
	if demo || token != "" {
		m.pollers = []module.Poller{{Source: "github", Interval: 10 * time.Minute, Timeout: 2 * time.Minute, StaleAfter: 30 * time.Minute, Fetch: f}}
	}
	return m
}

func (m *Module) ID() string               { return "github" }
func (m *Module) Pollers() []module.Poller { return m.pollers }

func (m *Module) get(ctx context.Context, path string, out any) error {
	return fetch.JSON(ctx, api+path, m.token, map[string]string{"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}, out)
}

// optional reports whether an error only means this detail is not available.
func optional(err error) bool {
	var s fetch.StatusError
	return errors.As(err, &s) && (s == 403 || s == 404)
}

func (m *Module) load(ctx context.Context) (any, time.Time, error) {
	d := Data{PRs: []PR{}, Repos: []Repo{}}
	var user struct{ Login string }
	if err := m.get(ctx, "/user", &user); err != nil {
		return nil, time.Time{}, fmt.Errorf("github /user: %w", err)
	}
	var search struct {
		Items []struct {
			Title   string `json:"title"`
			HTMLURL string `json:"html_url"`
			RepoURL string `json:"repository_url"`
		}
	}
	q := url.QueryEscape("is:pr is:open archived:false user:" + user.Login)
	if err := m.get(ctx, "/search/issues?per_page=50&q="+q, &search); err != nil {
		return nil, time.Time{}, fmt.Errorf("github search: %w", err)
	}
	for _, i := range search.Items {
		repo := i.RepoURL[len(api+"/repos/"):]
		d.PRs = append(d.PRs, PR{Repo: repo, Title: i.Title, URL: i.HTMLURL})
	}
	var repos []struct {
		FullName      string `json:"full_name"`
		HTMLURL       string `json:"html_url"`
		DefaultBranch string `json:"default_branch"`
		Archived      bool   `json:"archived"`
	}
	// The 15 most recently pushed repositories keep well under rate limits.
	if err := m.get(ctx, "/user/repos?affiliation=owner&sort=pushed&per_page=15", &repos); err != nil {
		return nil, time.Time{}, fmt.Errorf("github repos: %w", err)
	}
	for _, r := range repos {
		if r.Archived {
			continue
		}
		repo := Repo{Name: r.FullName, URL: r.HTMLURL}
		var alerts []struct{}
		err := m.get(ctx, "/repos/"+r.FullName+"/dependabot/alerts?state=open&severity=high,critical&per_page=100", &alerts)
		switch {
		case err == nil:
			n := len(alerts)
			repo.Alerts = &n
		case !optional(err):
			return nil, time.Time{}, fmt.Errorf("github alerts %s: %w", r.FullName, err)
		}
		var runs struct {
			Runs []struct{ Conclusion string } `json:"workflow_runs"`
		}
		err = m.get(ctx, "/repos/"+r.FullName+"/actions/runs?status=completed&per_page=1&branch="+url.QueryEscape(r.DefaultBranch), &runs)
		switch {
		case err == nil && len(runs.Runs) > 0:
			repo.CI = &runs.Runs[0].Conclusion
		case err != nil && !optional(err):
			return nil, time.Time{}, fmt.Errorf("github runs %s: %w", r.FullName, err)
		}
		d.Repos = append(d.Repos, repo)
	}
	return d, time.Now(), nil
}

func demoData(context.Context) (any, time.Time, error) {
	two, zero, ok, bad := 2, 0, "success", "failure"
	return Data{PRs: []PR{{"demo/board", "Add filters", "https://github.com"}}, Repos: []Repo{
		{"demo/board", "https://github.com", &two, &ok}, {"demo/site", "https://github.com", &zero, &bad}}}, time.Now(), nil
}

type View struct {
	Data    *Data          `json:"data"`
	Sources []module.State `json:"sources"`
}

func (m *Module) view(ctx context.Context, src module.Sources) (View, error) {
	v := View{Sources: []module.State{}}
	for _, p := range m.pollers {
		s, err := src.Get(ctx, p)
		if err != nil {
			return v, err
		}
		v.Sources = append(v.Sources, s)
		if s.State == "live" {
			if err := json.Unmarshal(s.Payload, &v.Data); err != nil {
				return v, err
			}
		}
	}
	return v, nil
}

func (m *Module) Routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/m/github/list", func(w http.ResponseWriter, r *http.Request) {
		v, err := m.view(r.Context(), m.src)
		if err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(v)
	})
}

func (m *Module) Attention(ctx context.Context, src module.Sources) ([]module.Item, error) {
	v, err := m.view(ctx, src)
	if err != nil {
		return nil, err
	}
	var out []module.Item
	add := func(key, title, detail string) {
		out = append(out, module.Item{Key: "github:" + key, Module: "github", Severity: "warn", Title: title, Detail: detail})
	}
	for _, s := range v.Sources {
		if s.State == "stale" || (s.State == "never" && s.Error != "") {
			add("source", "Sumber github tidak memberi data baru", s.Error)
		}
	}
	if v.Data == nil {
		return out, nil
	}
	for _, r := range v.Data.Repos {
		if r.Alerts != nil && *r.Alerts > 0 {
			add("alerts:"+r.Name, fmt.Sprintf("%d temuan tinggi di %s", *r.Alerts, r.Name), "Dependabot")
		}
		if r.CI != nil && *r.CI == "failure" {
			add("ci:"+r.Name, "CI gagal di "+r.Name, "Run terakhir di branch utama")
		}
	}
	return out, nil
}
