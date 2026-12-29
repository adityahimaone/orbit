package office

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
)

// Taiga lists the open stories, tasks and issues of one project that are assigned to the
// signed-in user. Taiga has no read-only account token, so the reading only is ours.
// API: https://docs.taiga.io/api.html
type Taiga struct {
	URL, Username, Password, Project string
	Titles                           bool
}

func (Taiga) Kind() string { return "taiga" }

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

func (t Taiga) Read(ctx context.Context) ([]Item, error) {
	base := strings.TrimRight(t.URL, "/")
	body, _ := json.Marshal(map[string]string{"type": "normal", "username": t.Username, "password": t.Password})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/api/v1/auth", bytes.NewReader(body))
	if err != nil {
		return nil, ErrUnreachable
	}
	req.Header.Set("Content-Type", "application/json")
	var me struct {
		ID    int    `json:"id"`
		Token string `json:"auth_token"`
	}
	if err := do(req, &me); err != nil {
		// Taiga answers a wrong password with 400.
		if strings.HasSuffix(err.Error(), "status 400") {
			return nil, ErrAuth
		}
		return nil, err
	}
	header := http.Header{"Authorization": {"Bearer " + me.Token}, "X-Disable-Pagination": {"True"}}
	var project struct {
		ID   int    `json:"id"`
		Name string `json:"name"`
	}
	if err := get(ctx, base+"/api/v1/projects/by_slug?slug="+url.QueryEscape(t.Project), header, &project); err != nil {
		return nil, err
	}
	out := []Item{}
	for _, l := range []struct{ section, list, filter, page string }{
		{"story", "userstories", "assigned_users", "us"},
		{"task", "tasks", "assigned_to", "task"},
		{"issue", "issues", "assigned_to", "issue"},
	} {
		query := url.Values{"project": {strconv.Itoa(project.ID)}, l.filter: {strconv.Itoa(me.ID)}, "status__is_closed": {"false"}}
		var found []taigaItem
		if err := get(ctx, base+"/api/v1/"+l.list+"?"+query.Encode(), header, &found); err != nil {
			return nil, err
		}
		for _, f := range found {
			// Checked here too: a server that does not know a filter returns everybody's work.
			if f.Closed || f.Status.Closed || (f.To != me.ID && !slices.Contains(f.Users, me.ID)) {
				continue
			}
			ref := strconv.Itoa(f.Ref)
			out = append(out, Item{Section: l.section, Ref: "#" + ref, Title: f.Subject, Status: f.Status.Name, Project: project.Name, Due: f.Due, At: unix(f.Modified),
				URL: base + "/project/" + url.PathEscape(t.Project) + "/" + l.page + "/" + ref})
		}
	}
	return finish(out, t.Titles), nil
}
