package office

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
)

// Taiga lists the open stories, tasks and issues of some projects that are assigned to the
// signed-in user. Taiga has no read-only account token, so the reading only is ours.
// API: https://docs.taiga.io/api.html
type Taiga struct {
	URL, Username, Password string
	Projects                []string
	Titles                  bool
	Client                  *http.Client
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

func (t Taiga) Read(ctx context.Context) ([]Item, bool, error) {
	base := strings.TrimRight(t.URL, "/")
	body, _ := json.Marshal(map[string]string{"type": "normal", "username": t.Username, "password": t.Password})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/api/v1/auth", bytes.NewReader(body))
	if err != nil {
		return nil, false, ErrUnreachable
	}
	req.Header.Set("Content-Type", "application/json")
	var me struct {
		ID    int    `json:"id"`
		Token string `json:"auth_token"`
	}
	if err := do(t.Client, req, &me); err != nil {
		// Taiga answers a wrong password with 400.
		if strings.HasSuffix(err.Error(), "status 400") {
			return nil, false, ErrAuth
		}
		return nil, false, err
	}
	header := http.Header{"Authorization": {"Bearer " + me.Token}, "X-Disable-Pagination": {"True"}}
	out := []Item{}
	for _, slug := range t.Projects {
		found, err := t.project(ctx, base, slug, me.ID, header)
		if err != nil {
			return nil, false, err
		}
		out = append(out, found...)
	}
	items, more := finish(out, t.Titles)
	return items, more, nil
}

func (t Taiga) project(ctx context.Context, base, slug string, me int, header http.Header) ([]Item, error) {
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
			out = append(out, Item{Section: l.section, Ref: "#" + ref, Title: f.Subject, Status: f.Status.Name, Project: project.Name, Due: f.Due, At: unix(f.Modified),
				URL: base + "/project/" + url.PathEscape(slug) + "/" + l.page + "/" + ref})
		}
	}
	return out, nil
}
