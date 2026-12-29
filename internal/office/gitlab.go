package office

import (
	"context"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
)

// GitLab lists merge requests to review and of your own, pending to-dos and recent activity.
// A personal access token with the read_api scope is enough and can write nothing.
// API: https://docs.gitlab.com/api/
type GitLab struct {
	URL, Token string
	Client     *http.Client
}

func (GitLab) Kind() string      { return "gitlab" }
func (g GitLab) Address() string { return g.URL }

type mergeRequest struct {
	Title   string `json:"title"`
	Text    string `json:"description"`
	URL     string `json:"web_url"`
	Updated string `json:"updated_at"`
	Draft   bool   `json:"draft"`
	Refs    struct {
		Full string `json:"full"`
	} `json:"references"`
}

type todo struct {
	Action  string `json:"action_name"`
	Type    string `json:"target_type"`
	URL     string `json:"target_url"`
	Created string `json:"created_at"`
	Target  struct {
		IID   int    `json:"iid"`
		Title string `json:"title"`
		Text  string `json:"description"`
	} `json:"target"`
	Project struct {
		Path string `json:"path_with_namespace"`
	} `json:"project"`
}

type event struct {
	Action  string `json:"action_name"`
	Type    string `json:"target_type"`
	IID     int    `json:"target_iid"`
	Title   string `json:"target_title"`
	Project int    `json:"project_id"`
	Created string `json:"created_at"`
	Push    *struct {
		Ref    string `json:"ref"`
		Commit string `json:"commit_title"`
	} `json:"push_data"`
}

type project struct {
	Path string `json:"path_with_namespace"`
	URL  string `json:"web_url"`
}

// TokenPage is where the owner makes a token, with its name and scope filled in.
func (g GitLab) TokenPage() string {
	return strings.TrimRight(g.URL, "/") + "/-/user_settings/personal_access_tokens?name=Orbit+(read+only)&scopes=read_api"
}

// Excess lists what this token may do beyond reading. An older GitLab does not tell.
func (g GitLab) Excess(ctx context.Context) []string {
	var self struct {
		Scopes []string `json:"scopes"`
	}
	if get(ctx, g.Client, strings.TrimRight(g.URL, "/")+"/api/v4/personal_access_tokens/self", http.Header{"Private-Token": {g.Token}}, &self) != nil {
		return nil
	}
	return slices.DeleteFunc(self.Scopes, func(s string) bool { return strings.HasPrefix(s, "read_") })
}

func (g GitLab) Read(ctx context.Context, _ bool) ([]Item, bool, error) {
	base := strings.TrimRight(g.URL, "/")
	header := http.Header{"Private-Token": {g.Token}}
	read := func(path string, out any) error { return get(ctx, g.Client, base+"/api/v4/"+path, header, out) }
	var me struct {
		ID int `json:"id"`
	}
	if err := read("user", &me); err != nil {
		return nil, false, err
	}
	out := []Item{}
	id := strconv.Itoa(me.ID)
	// One that is both yours and assigned to you is listed once.
	seen := map[string]bool{}
	// A full page means there is another one, which is not read.
	full := false
	for _, l := range []struct{ section, query string }{
		{"review", "scope=all&reviewer_id=" + id},
		{"mr", "scope=created_by_me"},
		{"mr", "scope=assigned_to_me"},
	} {
		var found []mergeRequest
		if err := read("merge_requests?state=opened&per_page=100&"+l.query, &found); err != nil {
			return nil, false, err
		}
		full = full || len(found) == 100
		for _, m := range found {
			if key := l.section + m.Refs.Full; seen[key] {
				continue
			} else {
				seen[key] = true
			}
			status := ""
			if m.Draft {
				status = "draft"
			}
			path, _, _ := strings.Cut(m.Refs.Full, "!")
			_, number, _ := strings.Cut(m.Refs.Full, "!")
			out = append(out, Item{Section: l.section, Ref: "!" + number, Title: m.Title, Text: m.Text, Status: status, Project: path, At: unix(m.Updated), URL: m.URL})
		}
	}
	var todos []todo
	if err := read("todos?state=pending&per_page=100", &todos); err != nil {
		return nil, false, err
	}
	full = full || len(todos) == 100
	for _, t := range todos {
		out = append(out, Item{Section: "todo", Ref: ref(t.Type, t.Target.IID), Title: t.Target.Title, Text: t.Target.Text, Status: plain(t.Action), Project: t.Project.Path, At: unix(t.Created), URL: t.URL})
	}
	var events []event
	if err := read("users/"+url.PathEscape(id)+"/events?per_page=30", &events); err != nil {
		return nil, false, err
	}
	// Events only carry a project's number. A project that can not be read keeps it.
	projects := map[int]project{}
	for _, e := range events {
		p, seen := projects[e.Project]
		if !seen {
			if err := read("projects/"+strconv.Itoa(e.Project)+"?simple=true", &p); err != nil {
				p = project{}
			}
			projects[e.Project] = p
		}
		item := Item{Section: "event", Ref: ref(e.Type, e.IID), Title: e.Title, Status: plain(e.Action), Project: p.Path, At: unix(e.Created), URL: p.URL}
		if e.Push != nil {
			// Branch and commit names are words of the work, so they count as a title.
			item.Ref, item.Title = "push", strings.TrimSpace(e.Push.Ref+": "+e.Push.Commit)
		}
		switch {
		case p.URL == "" || e.IID == 0:
		case e.Type == "MergeRequest":
			item.URL = p.URL + "/-/merge_requests/" + strconv.Itoa(e.IID)
		case e.Type == "Issue":
			item.URL = p.URL + "/-/issues/" + strconv.Itoa(e.IID)
		}
		out = append(out, item)
	}
	items, more := finish(out)
	return items, more || full, nil
}

func plain(v string) string { return strings.ReplaceAll(v, "_", " ") }

// ref is the short name GitLab itself uses: !12 for a merge request, #12 for an issue.
func ref(kind string, iid int) string {
	switch {
	case iid == 0:
		return "activity"
	case kind == "MergeRequest":
		return "!" + strconv.Itoa(iid)
	}
	return "#" + strconv.Itoa(iid)
}
