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
		"/api/v1/tasks":  `[]`,
		"/api/v1/issues": `[]`,
	})
	items, more, err := Taiga{URL: s.URL, Username: "u", Password: "p", Projects: []string{"board"}, Titles: true, Client: http.DefaultClient}.Read(context.Background())
	if err != nil || len(items) != 1 || more {
		t.Fatalf("items %v, error %v", items, err)
	}
	want := Item{Section: "story", Ref: "#1", Title: "Mine", Status: "Doing", Project: "Board", Due: "2027-01-02", At: 1797728400, URL: s.URL + "/project/board/us/1"}
	if items[0] != want {
		t.Fatalf("got %+v", items[0])
	}
}

func TestGitLabLeavesTitlesBehindUnlessAsked(t *testing.T) {
	s := server(t, map[string]string{
		"/api/v4/user":           `{"id":5}`,
		"/api/v4/merge_requests": `[{"title":"Secret plan","web_url":"https://git.example/g/p/-/merge_requests/4","references":{"full":"g/p!4"},"draft":true}]`,
		"/api/v4/todos":          `[{"action_name":"review_requested","target_type":"MergeRequest","target":{"iid":4,"title":"Secret plan"},"project":{"path_with_namespace":"g/p"}}]`,
		"/api/v4/users/5/events": `[{"action_name":"pushed to","project_id":9,"push_data":{"ref":"secret-branch","commit_title":"Secret commit"}}]`,
		"/api/v4/projects/9":     `{"path_with_namespace":"g/p","web_url":"https://git.example/g/p"}`,
	})
	items, _, err := GitLab{URL: s.URL, Token: "t", Client: http.DefaultClient}.Read(context.Background())
	// The same merge request is one to review and, only once, one of yours.
	if err != nil || len(items) != 4 {
		t.Fatalf("items %v, error %v", items, err)
	}
	sent, _ := json.Marshal(items)
	if strings.Contains(strings.ToLower(string(sent)), "secret") {
		t.Fatalf("a title left: %s", sent)
	}
	if items[0].Ref != "!4" || items[0].Project != "g/p" || items[0].Status != "draft" {
		t.Fatalf("got %+v", items[0])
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
		r, err := Collect(context.Background(), "acme", GitLab{URL: url, Token: "t", Client: client}, time.Now())
		if !errors.Is(err, code) || r.Error != code.Error() || r.Items != nil {
			t.Errorf("%s: %v, %+v", url, err, r)
		}
	}
}

func TestALongListIsCutAndSaysSo(t *testing.T) {
	items, more := finish(make([]Item, MaxItems+1), false)
	if len(items) != MaxItems || !more {
		t.Fatal(len(items), more)
	}
	if _, more = finish(items, false); more {
		t.Fatal("a list that fits is complete")
	}
}
