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
	Text    string `json:"text,omitempty"`
	Status  string `json:"status,omitempty"`
	Project string `json:"project,omitempty"`
	Due     string `json:"due,omitempty"`
	At      int64  `json:"at,omitempty"`
	URL     string `json:"url,omitempty"`
}

// Source is one plugin. Address is the server it reads. Read also says whether it left some out.
// Without content it returns no title and no description. Orbit decides that, see Hello.
type Source interface {
	Kind() string
	Address() string
	Read(ctx context.Context, content bool) (items []Item, more bool, err error)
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

const (
	maxTitle = 200
	maxText  = 2000
	// All descriptions of one report together, so that it stays within what Orbit takes.
	maxTexts = 300_000
)

func cut(v string, max int) string {
	if r := []rune(v); len(r) > max {
		return string(r[:max])
	}
	return v
}

// finish puts the newest first and caps the report.
func finish(items []Item) ([]Item, bool) {
	sort.SliceStable(items, func(i, j int) bool { return items[i].At > items[j].At })
	more := len(items) > MaxItems
	if more {
		items = items[:MaxItems]
	}
	return items, more
}

// words drops titles and descriptions that must stay here, and shortens the others to what Orbit
// keeps, so that the rest never crosses the network. The newest items get their description first.
func words(items []Item, content bool) {
	left := maxTexts
	for i := range items {
		if !content {
			items[i].Title, items[i].Text = "", ""
			continue
		}
		items[i].Title = cut(items[i].Title, maxTitle)
		items[i].Text = cut(strings.TrimSpace(items[i].Text), maxText)
		size, _ := encode(items[i].Text)
		if left -= len(size); left < 0 {
			items[i].Text = ""
		}
	}
}

// encode leaves < and > as they are. Escaped they take six bytes each.
func encode(v any) ([]byte, error) {
	var b bytes.Buffer
	e := json.NewEncoder(&b)
	e.SetEscapeHTML(false)
	err := e.Encode(v)
	return b.Bytes(), err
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
	Content   bool    `json:"content,omitempty"` // titles and descriptions are in it
	Error     string  `json:"error,omitempty"`
}

// Collect reads one source. A failed read never carries items, so old data stays marked old.
func Collect(ctx context.Context, company string, s Source, content bool, now time.Time) (Report, error) {
	r := Report{Company: company, Plugin: s.Kind()}
	items, more, err := s.Read(ctx, content)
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
	words(items, content)
	r.Content = content
	r.Collected, r.Items, r.More = now.UTC().Format(time.RFC3339), &items, more
	return r, nil
}

// What went wrong between this computer and Orbit, in words that say what to do.
var (
	ErrCode   = errors.New("this code was used or is older than 10 minutes: make a new one in Orbit, Office, Connect")
	ErrToken  = errors.New("Orbit does not know this computer any more: make a new code in Orbit, Office, Connect")
	ErrAccess = errors.New("Cloudflare Access refused its service token: it expired, or it is not allowed for /api/agent")
	ErrOff    = errors.New("the Office module is switched off in Orbit, Settings")
	ErrGone   = errors.New("this company or plugin is not in Orbit any more")
)

func (o Orbit) post(ctx context.Context, path string, in, out any) error {
	body, err := encode(in)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(o.URL, "/")+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if o.Token != "" {
		req.Header.Set("Authorization", "Bearer "+o.Token)
	}
	if o.AccessClientID != "" {
		req.Header.Set("CF-Access-Client-Id", o.AccessClientID)
		req.Header.Set("CF-Access-Client-Secret", o.AccessSecret)
	}
	res, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("orbit: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusOK && strings.HasPrefix(res.Header.Get("Content-Type"), "application/json") {
		return json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(out)
	}
	var said struct {
		Error string `json:"error"`
	}
	if json.NewDecoder(io.LimitReader(res.Body, 4<<10)).Decode(&said) != nil {
		// Orbit always answers with JSON, so this page came from what is in front of it.
		if res.StatusCode < 500 {
			return ErrAccess
		}
		return fmt.Errorf("orbit answered %d", res.StatusCode)
	}
	switch said.Error {
	case "office_code":
		return ErrCode
	case "unauthorized", "missing_scope":
		return ErrToken
	case "module_off":
		return ErrOff
	case "unknown_company", "unknown_plugin":
		return ErrGone
	}
	return fmt.Errorf("orbit answered %d %s", res.StatusCode, said.Error)
}

// Push sends one report.
func (o Orbit) Push(ctx context.Context, r Report) error {
	return o.post(ctx, "/api/agent/office", r, &struct{}{})
}

// Plugin is what the owner set in Orbit: the address, and whether titles and descriptions may leave.
type Plugin struct {
	Link    string `json:"link"`
	Content bool   `json:"content"`
}

// Hello says that this computer runs and how it reaches each tool, and gets the plugins.
func (o Orbit) Hello(ctx context.Context, steps map[string]string) (map[string]Plugin, error) {
	var out struct {
		Plugins map[string]Plugin `json:"plugins"`
	}
	err := o.post(ctx, "/api/agent/office/hello", map[string]any{"company": o.Company, "steps": steps}, &out)
	return out.Plugins, err
}

// Pair trades a one-time code for the company and a token that writes for it.
func (o Orbit) Pair(ctx context.Context, code string) (company, token string, err error) {
	var out struct {
		Company string `json:"company"`
		Token   string `json:"token"`
	}
	o.Token = ""
	if err = o.post(ctx, "/api/agent/office/pair", map[string]string{"code": code}, &out); err == nil && (out.Company == "" || out.Token == "") {
		err = ErrAccess
	}
	return out.Company, out.Token, err
}
