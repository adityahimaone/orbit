// Package office reads work tools that only the office network reaches and reports the
// owner's open items to Orbit. It reads and nothing else: every request to a work tool is a
// GET, except the sign-in that Taiga needs. Its passwords never leave this computer.
package office

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"
)

// The codes Orbit keeps. An error text could hold an address, so none is ever sent.
var (
	ErrAuth        = errors.New("auth_failed")
	ErrUnreachable = errors.New("unreachable")
	ErrAnswer      = errors.New("bad_answer")
)

// MaxItems is the most Orbit takes in one report.
const MaxItems = 500

// Item is one line. See web/src/office.ts.
type Item struct {
	Section string `json:"section"`
	Ref     string `json:"ref"`
	Title   string `json:"title,omitempty"`
	Status  string `json:"status,omitempty"`
	Project string `json:"project,omitempty"`
	Due     string `json:"due,omitempty"`
	At      int64  `json:"at,omitempty"`
	URL     string `json:"url,omitempty"`
}

// Source is one plugin. Address is the server it reads. Read also says whether it left some out.
type Source interface {
	Kind() string
	Address() string
	Read(context.Context) (items []Item, more bool, err error)
}

// A redirect would carry the token to another address, so none is followed.
var client = &http.Client{Timeout: 30 * time.Second, CheckRedirect: stay}

func stay(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

func do(client *http.Client, req *http.Request, out any) error {
	res, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("%w: %w", ErrUnreachable, err)
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode == http.StatusUnauthorized || res.StatusCode == http.StatusForbidden:
		return ErrAuth
	case res.StatusCode/100 != 2:
		return fmt.Errorf("%w: status %d", ErrAnswer, res.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 8<<20)).Decode(out); err != nil {
		return ErrAnswer
	}
	return nil
}

func get(ctx context.Context, client *http.Client, url string, header http.Header, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return ErrUnreachable
	}
	req.Header = header
	return do(client, req, out)
}

// unix reads the timestamps of both tools. Zero when there is none.
func unix(v string) int64 {
	t, err := time.Parse(time.RFC3339, v)
	if err != nil {
		return 0
	}
	return t.Unix()
}

// finish puts the newest first, caps the report and drops titles that must stay here.
func finish(items []Item, titles bool) ([]Item, bool) {
	sort.SliceStable(items, func(i, j int) bool { return items[i].At > items[j].At })
	more := len(items) > MaxItems
	if more {
		items = items[:MaxItems]
	}
	if !titles {
		for i := range items {
			items[i].Title = ""
		}
	}
	for i := range items {
		// Orbit keeps 200 characters. Cut here, so a long one never crosses the network.
		if r := []rune(items[i].Title); len(r) > 200 {
			items[i].Title = string(r[:200])
		}
	}
	return items, more
}

// Orbit is where reports go. The token may write office reports and nothing else.
type Orbit struct {
	URL, Token, AccessClientID, AccessSecret, Company string
}

// Report is what one plugin sends: its items, or why it has none.
type Report struct {
	Company   string  `json:"company"`
	Plugin    string  `json:"plugin"`
	Collected string  `json:"collected_at,omitempty"`
	Items     *[]Item `json:"items,omitempty"`
	More      bool    `json:"more,omitempty"`
	Error     string  `json:"error,omitempty"`
}

// Collect reads one source. A failed read never carries items, so old data stays marked old.
func Collect(ctx context.Context, company string, s Source, now time.Time) (Report, error) {
	r := Report{Company: company, Plugin: s.Kind()}
	items, more, err := s.Read(ctx)
	if err != nil {
		r.Error = ErrAnswer.Error()
		for _, known := range []error{ErrAuth, ErrUnreachable} {
			if errors.Is(err, known) {
				r.Error = known.Error()
			}
		}
		return r, err
	}
	if items == nil {
		items = []Item{}
	}
	r.Collected, r.Items, r.More = now.UTC().Format(time.RFC3339), &items, more
	return r, nil
}

// Push sends one report.
func (o Orbit) Push(ctx context.Context, r Report) error {
	body, err := json.Marshal(r)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(o.URL, "/")+"/api/agent/office", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+o.Token)
	if o.AccessClientID != "" {
		req.Header.Set("CF-Access-Client-Id", o.AccessClientID)
		req.Header.Set("CF-Access-Client-Secret", o.AccessSecret)
	}
	res, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("orbit: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		msg, _ := io.ReadAll(io.LimitReader(res.Body, 200))
		return fmt.Errorf("orbit answered %d %s", res.StatusCode, bytes.TrimSpace(msg))
	}
	return nil
}
