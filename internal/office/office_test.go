package office

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// server answers by path and fails the test on anything that could change a work tool.
func server(t *testing.T, answers map[string]string) *httptest.Server {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.URL.Path != "/api/v1/auth" {
			t.Errorf("not read only: %s %s", r.Method, r.URL.Path)
		}
		body, ok := answers[r.URL.Path]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		_, _ = io.WriteString(w, body)
	}))
	t.Cleanup(s.Close)
	return s
}

func TestTaigaKeepsOnlyMyOpenWork(t *testing.T) {
	s := server(t, map[string]string{
		"/api/v1/auth":             `{"id":7,"auth_token":"t"}`,
		"/api/v1/projects/by_slug": `{"id":3,"name":"Board"}`,
		"/api/v1/userstories": `[{"ref":1,"subject":"Mine","assigned_users":[7],"status_extra_info":{"name":"Doing"},"due_date":"2027-01-02","modified_date":"2026-12-20T01:00:00Z"},
			{"ref":2,"subject":"Someone else","assigned_to":8,"status_extra_info":{"name":"Doing"}},
			{"ref":3,"subject":"Done","assigned_to":7,"status_extra_info":{"name":"Done","is_closed":true}}]`,
		"/api/v1/tasks":         `[]`,
		"/api/v1/issues":        `[]`,
		"/api/v1/userstories/0": `{"description":"Why"}`,
	})
	items, more, err := Taiga{URL: s.URL, Username: "u", Password: "p", Projects: []string{"board"}, Client: http.DefaultClient}.Read(context.Background(), true)
	if err != nil || len(items) != 1 || more {
		t.Fatalf("items %v, error %v", items, err)
	}
	want := Item{Section: "story", Ref: "#1", Title: "Mine", Text: "Why", Status: "Doing", Project: "Board", Due: "2027-01-02", At: 1797728400, URL: s.URL + "/project/board/us/1"}
	if items[0] != want {
		t.Fatalf("got %+v", items[0])
	}
}

func TestGitLabSendsWordsOnlyWhenAllowed(t *testing.T) {
	s := server(t, map[string]string{
		"/api/v4/user":           `{"id":5}`,
		"/api/v4/merge_requests": `[{"title":"Secret plan","description":"Secret <why>","web_url":"https://git.example/g/p/-/merge_requests/4","references":{"full":"g/p!4"},"draft":true}]`,
		"/api/v4/todos":          `[{"action_name":"review_requested","target_type":"MergeRequest","target":{"iid":4,"title":"Secret plan","description":"Secret why"},"project":{"path_with_namespace":"g/p"}}]`,
		"/api/v4/users/5/events": `[{"action_name":"pushed to","project_id":9,"push_data":{"ref":"secret-branch","commit_title":"Secret commit"}}]`,
		"/api/v4/projects/9":     `{"path_with_namespace":"g/p","web_url":"https://git.example/g/p"}`,
	})
	read := func(content bool) Report {
		r, err := Collect(context.Background(), "acme", GitLab{URL: s.URL, Token: "t", Client: http.DefaultClient}, content, time.Now())
		// The same merge request is one to review and, only once, one of yours.
		if err != nil || len(*r.Items) != 4 || r.Content != content {
			t.Fatalf("report %+v, error %v", r, err)
		}
		return r
	}
	sent, _ := json.Marshal(read(false))
	if strings.Contains(strings.ToLower(string(sent)), "secret") {
		t.Fatalf("words left: %s", sent)
	}
	if first := (*read(true).Items)[0]; first.Title != "Secret plan" || first.Text != "Secret <why>" || first.Ref != "!4" || first.Project != "g/p" || first.Status != "draft" {
		t.Fatalf("got %+v", first)
	}
}

func TestTaigaAsksForADescriptionOnceAndNotWithoutPermission(t *testing.T) {
	asked, broken := 0, false
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		out := map[string]string{
			"/api/v1/auth":             `{"id":7,"auth_token":"t"}`,
			"/api/v1/projects/by_slug": `{"id":3,"name":"Board"}`,
			"/api/v1/userstories":      `[]`,
			"/api/v1/tasks":            `[{"id":91,"ref":1,"subject":"Mine","assigned_to":7,"modified_date":"2026-12-20T01:00:00Z"}]`,
			"/api/v1/issues":           `[]`,
			"/api/v1/tasks/91":         `{"description":"Why"}`,
		}[r.URL.Path]
		if r.URL.Path == "/api/v1/tasks/91" {
			asked++
			if broken {
				w.WriteHeader(http.StatusInternalServerError)
			}
		}
		_, _ = io.WriteString(w, out)
	}))
	defer s.Close()
	source := Taiga{URL: s.URL, Projects: []string{"board"}, Client: http.DefaultClient, Known: map[string]Known{}}
	read := func(content bool) Item {
		items, _, err := source.Read(context.Background(), content)
		if err != nil || len(items) != 1 {
			t.Fatal(items, err)
		}
		return items[0]
	}
	if read(false); asked != 0 {
		t.Fatal("a description was read without permission")
	}
	broken = true
	if got := read(true); got.Title != "Mine" || got.Text != "" {
		t.Fatalf("a failed description must not lose the item: %+v", got)
	}
	broken = false
	if got := read(true); got.Text != "Why" || asked != 2 {
		t.Fatalf("not tried again: %+v, %d", got, asked)
	}
	if got := read(true); got.Text != "Why" || asked != 2 {
		t.Fatalf("an item that did not change was read again: %+v, %d", got, asked)
	}
}

func TestDescriptionsStayWithinOneReport(t *testing.T) {
	items := make([]Item, 400)
	for i := range items {
		items[i] = Item{Title: strings.Repeat("é", 300), Text: strings.Repeat("<", 3000)}
	}
	words(items, true)
	total := 0
	for _, i := range items {
		total += len(i.Text)
	}
	if len([]rune(items[0].Title)) != maxTitle || len(items[0].Text) != maxText || items[399].Text != "" || total > maxTexts {
		t.Fatal(len(items[0].Text), total)
	}
}

func TestAFailedReadSendsACodeAndNoItems(t *testing.T) {
	refused := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusUnauthorized) }))
	defer refused.Close()
	moved := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://elsewhere.invalid/", http.StatusFound)
	}))
	defer moved.Close()
	for url, code := range map[string]error{refused.URL: ErrAuth, moved.URL: ErrAnswer, "http://127.0.0.1:1": ErrUnreachable} {
		r, err := Collect(context.Background(), "acme", GitLab{URL: url, Token: "t", Client: client}, true, time.Now())
		if !errors.Is(err, code) || r.Error != code.Error() || r.Items != nil {
			t.Errorf("%s: %v, %+v", url, err, r)
		}
	}
}

func TestALongListIsCutAndSaysSo(t *testing.T) {
	items, more := finish(make([]Item, MaxItems+1))
	if len(items) != MaxItems || !more {
		t.Fatal(len(items), more)
	}
	if _, more = finish(items); more {
		t.Fatal("a list that fits is complete")
	}
}
