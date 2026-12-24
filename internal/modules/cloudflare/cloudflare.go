// Package cloudflare reads zones, Workers and R2 buckets, and checks that each
// proxied hostname answers and how long its certificate is valid.
package cloudflare

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/adityahimaone/orbit/internal/module"
	"github.com/adityahimaone/orbit/internal/modules/fetch"
)

const api = "https://api.cloudflare.com/client/v4"

type Zone struct {
	Name   string `json:"name"`
	Status string `json:"status"`
}

type Worker struct {
	Name       string `json:"name"`
	DeployedAt string `json:"deployed_at,omitempty"`
}

type Account struct {
	Zones          []Zone   `json:"zones"`
	Hostnames      []string `json:"hostnames"`
	Workers        []Worker `json:"workers"`
	Buckets        []string `json:"buckets"`
	TokenExpiresOn string   `json:"token_expires_on,omitempty"`
}

// Host is one uptime check. CertExpires is 0 when no certificate was seen.
type Host struct {
	Name        string `json:"name"`
	Status      int    `json:"status"` // 0 = no answer
	CertExpires int64  `json:"cert_expires"`
}

type Options struct {
	Token, AccountID string
	ExtraHosts       []string // hostnames outside Cloudflare, checked too
	Demo             bool
}

type Module struct {
	o       Options
	pollers []module.Poller
	src     module.Sources
}

func New(o Options, src module.Sources) *Module {
	m := &Module{o: o, src: src}
	account, hosts := m.account, m.hosts
	if o.Demo {
		account, hosts = demoAccount, demoHosts
	}
	if o.Demo || o.Token != "" {
		m.pollers = append(m.pollers, module.Poller{Source: "cloudflare", Interval: 5 * time.Minute, Timeout: time.Minute, StaleAfter: 15 * time.Minute, Fetch: account})
	}
	if o.Demo || o.Token != "" || len(o.ExtraHosts) > 0 {
		m.pollers = append(m.pollers, module.Poller{Source: "uptime", Interval: 2 * time.Minute, Timeout: time.Minute, StaleAfter: 6 * time.Minute, Fetch: hosts})
	}
	return m
}

func (m *Module) ID() string               { return "cloudflare" }
func (m *Module) Pollers() []module.Poller { return m.pollers }

type envelope[T any] struct {
	Success bool `json:"success"`
	Result  T    `json:"result"`
	Info    struct {
		TotalPages int `json:"total_pages"`
	} `json:"result_info"`
}

func get[T any](ctx context.Context, token, path string) (envelope[T], error) {
	var e envelope[T]
	err := fetch.JSON(ctx, api+path, token, nil, &e)
	if err == nil && !e.Success {
		err = errors.New("request was not successful")
	}
	if err != nil {
		route, _, _ := strings.Cut(path, "?")
		return e, fmt.Errorf("cloudflare %s: %w", route, err)
	}
	return e, nil
}

func all[T any](ctx context.Context, token, path string) ([]T, error) {
	var out []T
	sep := "?"
	if strings.Contains(path, "?") {
		sep = "&"
	}
	for page := 1; page <= 20; page++ {
		e, err := get[[]T](ctx, token, fmt.Sprintf("%s%spage=%d&per_page=50", path, sep, page))
		if err != nil {
			return nil, err
		}
		out = append(out, e.Result...)
		if page >= e.Info.TotalPages {
			break
		}
	}
	return out, nil
}

func (m *Module) account(ctx context.Context) (any, time.Time, error) {
	a := Account{Zones: []Zone{}, Hostnames: []string{}, Workers: []Worker{}, Buckets: []string{}}
	t := m.o.Token
	zones, err := all[struct{ ID, Name, Status string }](ctx, t, "/zones")
	if err != nil {
		return nil, time.Time{}, err
	}
	for _, z := range zones {
		a.Zones = append(a.Zones, Zone{Name: z.Name, Status: z.Status})
		recs, err := all[struct {
			Name, Type string
			Proxied    bool
		}](ctx, t, "/zones/"+url.PathEscape(z.ID)+"/dns_records")
		if err != nil {
			return nil, time.Time{}, err
		}
		for _, r := range recs {
			if r.Proxied && (r.Type == "A" || r.Type == "AAAA" || r.Type == "CNAME") && !strings.Contains(r.Name, "*") {
				a.Hostnames = append(a.Hostnames, r.Name)
			}
		}
	}
	slices.Sort(a.Hostnames)
	a.Hostnames = slices.Compact(a.Hostnames)
	if id := url.PathEscape(m.o.AccountID); id != "" {
		scripts, err := get[[]struct{ ID string }](ctx, t, "/accounts/"+id+"/workers/scripts")
		if err != nil {
			return nil, time.Time{}, err
		}
		for _, s := range scripts.Result {
			d, err := get[struct {
				Deployments []struct {
					CreatedOn string `json:"created_on"`
				}
			}](ctx, t, "/accounts/"+id+"/workers/scripts/"+url.PathEscape(s.ID)+"/deployments")
			if err != nil {
				return nil, time.Time{}, err
			}
			w := Worker{Name: s.ID}
			if len(d.Result.Deployments) > 0 { // newest first
				w.DeployedAt = d.Result.Deployments[0].CreatedOn
			}
			a.Workers = append(a.Workers, w)
		}
		buckets, err := get[struct{ Buckets []struct{ Name string } }](ctx, t, "/accounts/"+id+"/r2/buckets")
		if err != nil {
			return nil, time.Time{}, err
		}
		for _, b := range buckets.Result.Buckets {
			a.Buckets = append(a.Buckets, b.Name)
		}
	}
	// Expiry of the token in use. Account-owned tokens can not call this
	// endpoint, so a failure only leaves the expiry unknown.
	if v, err := get[struct {
		ExpiresOn string `json:"expires_on"`
	}](ctx, t, "/user/tokens/verify"); err == nil {
		a.TokenExpiresOn = v.Result.ExpiresOn
	}
	return a, time.Now(), nil
}

func check(ctx context.Context, client *http.Client, name string) Host {
	h := Host{Name: name}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, "https://"+name+"/", nil)
	if err != nil {
		return h
	}
	res, err := client.Do(req)
	if err != nil {
		return h
	}
	res.Body.Close()
	h.Status = res.StatusCode
	if res.TLS != nil && len(res.TLS.PeerCertificates) > 0 {
		h.CertExpires = res.TLS.PeerCertificates[0].NotAfter.Unix()
	}
	return h
}

func (m *Module) hosts(ctx context.Context) (any, time.Time, error) {
	names := slices.Clone(m.o.ExtraHosts)
	if len(m.pollers) > 0 && m.o.Token != "" {
		s, err := m.src.Get(ctx, m.pollers[0])
		if err != nil {
			return nil, time.Time{}, err
		}
		if s.State == "never" {
			return nil, time.Time{}, errors.New("hostname list not loaded yet")
		}
		var a Account
		if err := json.Unmarshal(s.Payload, &a); err != nil {
			return nil, time.Time{}, err
		}
		names = append(names, a.Hostnames...)
	}
	slices.Sort(names)
	names = slices.Compact(names)
	if len(names) > 100 {
		names = names[:100]
	}
	out := make([]Host, len(names))
	var wg sync.WaitGroup
	limit := make(chan struct{}, 8)
	for i, n := range names {
		wg.Go(func() {
			limit <- struct{}{}
			defer func() { <-limit }()
			out[i] = check(ctx, fetch.Client, n)
		})
	}
	wg.Wait()
	return out, time.Now(), ctx.Err()
}

type View struct {
	Account *Account       `json:"account"`
	Hosts   []Host         `json:"hosts"`
	Sources []module.State `json:"sources"`
}

// view drops data from sources that are not live, so old values never look current.
func (m *Module) view(ctx context.Context, src module.Sources) (View, error) {
	v := View{Hosts: []Host{}, Sources: []module.State{}}
	for _, p := range m.pollers {
		s, err := src.Get(ctx, p)
		if err != nil {
			return v, err
		}
		v.Sources = append(v.Sources, s)
		if s.State != "live" {
			continue
		}
		if p.Source == "cloudflare" {
			err = json.Unmarshal(s.Payload, &v.Account)
		} else {
			err = json.Unmarshal(s.Payload, &v.Hosts)
		}
		if err != nil {
			return v, err
		}
	}
	return v, nil
}

func (m *Module) Routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/m/cloudflare/list", func(w http.ResponseWriter, r *http.Request) {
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
	add := func(key, sev, title, detail string) {
		out = append(out, module.Item{Key: "cloudflare:" + key, Module: "cloudflare", Severity: sev, Title: title, Detail: detail})
	}
	for _, s := range v.Sources {
		if s.State == "stale" || (s.State == "never" && s.Error != "") {
			add("source:"+s.Source, "warn", "Sumber "+s.Source+" tidak memberi data baru", s.Error)
		}
	}
	days := func(t time.Time) int { return int(time.Until(t).Hours() / 24) }
	for _, h := range v.Hosts {
		switch {
		case h.Status == 0 || h.Status >= 500:
			add("down:"+h.Name, "danger", h.Name+" tidak menjawab", fmt.Sprintf("HTTP %d", h.Status))
		case h.CertExpires > 0 && days(time.Unix(h.CertExpires, 0)) < 14:
			d := days(time.Unix(h.CertExpires, 0))
			sev := "warn"
			if d < 3 {
				sev = "danger"
			}
			add("cert:"+h.Name, sev, fmt.Sprintf("Sertifikat %s habis %d hari lagi", h.Name, d), "Dicek dari server Orbit")
		}
	}
	if v.Account != nil && v.Account.TokenExpiresOn != "" {
		if t, err := time.Parse(time.RFC3339, v.Account.TokenExpiresOn); err == nil && days(t) < 14 {
			add("token", "warn", fmt.Sprintf("Token Cloudflare habis %d hari lagi", days(t)), "Buat token baca yang baru")
		}
	}
	return out, nil
}
