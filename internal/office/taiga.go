package office

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
)

// Taiga lists the open stories, tasks and issues of some projects that are assigned to the
// signed-in user. Taiga has no read-only account token, so the reading only is ours.
// API: https://docs.taiga.io/api.html
type Taiga struct {
	URL, Username, Password string
	Projects                []string
	Client                  *http.Client
	// Known keeps descriptions between reads, so that only items that changed are asked for again.
	// Nil: every read asks for all of them.
	Known map[string]Known
}

// Known is the description of an item as it was at a time.
type Known struct {
	At   int64
	Text string
}

func (Taiga) Kind() string      { return "taiga" }
func (t Taiga) Address() string { return t.URL }

// Boards reads the server and the projects from board addresses, as copied from a browser.
func Boards(list string) (server string, projects []string, err error) {
	for _, address := range strings.Split(list, ",") {
		if address = strings.TrimSpace(address); address == "" {
			continue
		}
		base, rest, ok := strings.Cut(address, "/project/")
		slug := strings.FieldsFunc(rest, func(r rune) bool { return r == '/' || r == '?' || r == '#' })
		if !ok || len(slug) == 0 || !strings.HasPrefix(base, "http") {
			return "", nil, errors.New("TAIGA_BOARDS: each address looks like https://taiga.example.com/project/name/kanban")
		}
		// The password goes to one server only.
		if server != "" && server != base {
			return "", nil, errors.New("TAIGA_BOARDS: all boards must be on one server")
		}
		server = base
		if !slices.Contains(projects, slug[0]) {
			projects = append(projects, slug[0])
		}
	}
	return server, projects, nil
}

type taigaItem struct {
	ID       int    `json:"id"`
	Ref      int    `json:"ref"`
	Subject  string `json:"subject"`
	Due      string `json:"due_date"`
	Modified string `json:"modified_date"`
	Closed   bool   `json:"is_closed"`
	To       int    `json:"assigned_to"`
	Users    []int  `json:"assigned_users"`
	Status   struct {
		Name   string `json:"name"`
		Closed bool   `json:"is_closed"`
	} `json:"status_extra_info"`
}

// login returns the id of the owner and the header for the requests after it.
func (t Taiga) login(ctx context.Context) (int, http.Header, error) {
	body, _ := json.Marshal(map[string]string{"type": "normal", "username": t.Username, "password": t.Password})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, t.base()+"/api/v1/auth", bytes.NewReader(body))
	if err != nil {
		return 0, nil, ErrUnreachable
	}
	req.Header.Set("Content-Type", "application/json")
	var me struct {
		ID    int    `json:"id"`
		Token string `json:"auth_token"`
	}
	if err := do(t.Client, req, &me); err != nil {
		// Taiga answers a wrong password with 400.
		if strings.HasSuffix(err.Error(), "status 400") {
			return 0, nil, ErrAuth
		}
		return 0, nil, err
	}
	return me.ID, http.Header{"Authorization": {"Bearer " + me.Token}, "X-Disable-Pagination": {"True"}}, nil
}

func (t Taiga) base() string { return strings.TrimRight(t.URL, "/") }

// Board is a project the owner is a member of.
type Board struct {
	Name string `json:"name"`
	Slug string `json:"slug"`
}

// Mine lists the projects of the owner. It also shows that the sign-in works.
func (t Taiga) Mine(ctx context.Context) ([]Board, error) {
	me, header, err := t.login(ctx)
	if err != nil {
		return nil, err
	}
	var out []Board
	err = get(ctx, t.Client, t.base()+"/api/v1/projects?member="+strconv.Itoa(me), header, &out)
	return out, err
}

func (t Taiga) Read(ctx context.Context, content bool) ([]Item, bool, error) {
	me, header, err := t.login(ctx)
	if err != nil {
		return nil, false, err
	}
	out := []Item{}
	pages := map[string]string{}
	for _, slug := range t.Projects {
		found, err := t.project(ctx, slug, me, header, pages)
		if err != nil {
			return nil, false, err
		}
		out = append(out, found...)
	}
	items, more := finish(out)
	if content {
		t.describe(ctx, items, pages, header)
	}
	return items, more, nil
}

// describe adds the descriptions. Taiga leaves them out of its lists, so each takes a request of
// its own, a few at a time. When one fails the rest waits for the next read: the lists are worth
// sending without them.
func (t Taiga) describe(ctx context.Context, items []Item, pages map[string]string, header http.Header) {
	known := make(map[string]Known, len(items))
	var lock sync.Mutex
	var group sync.WaitGroup
	var failed atomic.Bool
	turns := make(chan struct{}, 4)
	for i := range items {
		item := &items[i]
		if k, ok := t.Known[item.URL]; ok && k.At == item.At && k.At > 0 {
			item.Text = k.Text
			lock.Lock()
			known[item.URL] = k
			lock.Unlock()
			continue
		}
		turns <- struct{}{}
		if failed.Load() {
			<-turns
			continue
		}
		group.Go(func() {
			defer func() { <-turns }()
			var one struct {
				Text string `json:"description"`
			}
			if get(ctx, t.Client, pages[item.URL], header, &one) != nil {
				failed.Store(true)
				return
			}
			item.Text = cut(one.Text, maxText)
			lock.Lock()
			known[item.URL] = Known{item.At, item.Text}
			lock.Unlock()
		})
	}
	group.Wait()
	if t.Known != nil {
		clear(t.Known)
		maps.Copy(t.Known, known)
	}
}

// project also notes in pages where each item is read alone.
func (t Taiga) project(ctx context.Context, slug string, me int, header http.Header, pages map[string]string) ([]Item, error) {
	base := t.base()
	var project struct {
		ID   int    `json:"id"`
		Name string `json:"name"`
	}
	if err := get(ctx, t.Client, base+"/api/v1/projects/by_slug?slug="+url.QueryEscape(slug), header, &project); err != nil {
		return nil, err
	}
	out := []Item{}
	for _, l := range []struct{ section, list, filter, page string }{
		{"story", "userstories", "assigned_users", "us"},
		{"task", "tasks", "assigned_to", "task"},
		{"issue", "issues", "assigned_to", "issue"},
	} {
		query := url.Values{"project": {strconv.Itoa(project.ID)}, l.filter: {strconv.Itoa(me)}, "status__is_closed": {"false"}}
		var found []taigaItem
		if err := get(ctx, t.Client, base+"/api/v1/"+l.list+"?"+query.Encode(), header, &found); err != nil {
			return nil, err
		}
		for _, f := range found {
			// Checked here too: a server that does not know a filter returns everybody's work.
			if f.Closed || f.Status.Closed || (f.To != me && !slices.Contains(f.Users, me)) {
				continue
			}
			ref := strconv.Itoa(f.Ref)
			page := base + "/project/" + url.PathEscape(slug) + "/" + l.page + "/" + ref
			pages[page] = base + "/api/v1/" + l.list + "/" + strconv.Itoa(f.ID)
			out = append(out, Item{Section: l.section, Ref: "#" + ref, Title: f.Subject, Status: f.Status.Name, Project: project.Name, Due: f.Due, At: unix(f.Modified), URL: page})
		}
	}
	return out, nil
}
