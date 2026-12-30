package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/adityahimaone/orbit/internal/link"
)

func TestHubRun(t *testing.T) {
	var got, answer string
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got = r.Header.Get("Authorization") + " " + r.Header.Get("CF-Access-Client-Id") + " " + string(b)
		if answer == "" {
			http.Redirect(w, r, "https://login.example.com/", http.StatusFound)
			return
		}
		_, _ = io.WriteString(w, answer)
	}))
	defer s.Close()
	h := hub{URL: s.URL, Token: "secret", AccessID: "id", AccessSecret: "x"}

	answer = `{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"hi"},{"type":"image","data":"x"}],"isError":true}}`
	text, failed, err := h.run("call", map[string]any{"tool": "a/b"})
	if text != "hi\n[image]" || !failed || err != nil {
		t.Errorf("%q %v %v", text, failed, err)
	}
	if want := `Bearer secret id {"id":1,"jsonrpc":"2.0","method":"tools/call","params":{"arguments":{"tool":"a/b"},"name":"call"}}`; got != want {
		t.Errorf("sent %s", got)
	}
	answer = `{"jsonrpc":"2.0","id":1,"error":{"code":-32001,"message":"Unauthorized\u001b[2J"}}`
	if _, _, err := h.run("call", nil); err == nil || err.Error() != "Unauthorized?[2J" {
		t.Errorf("error %v", err)
	}
	answer = ""
	if _, _, err := h.run("call", nil); err == nil || strings.Contains(err.Error(), "secret") {
		t.Errorf("followed a redirect, or showed the token: %v", err)
	}
}

func TestOpenHub(t *testing.T) {
	for _, n := range []string{"ORBIT_MCP_TOKEN", "ORBIT_MCP_ACCESS_ID", "ORBIT_MCP_ACCESS_SECRET"} {
		t.Setenv(n, "value")
	}
	for url, ok := range map[string]bool{"https://orbit.example.com/mcp/terminal": true, "http://localhost:8787/mcp/terminal": true, "http://orbit.example.com/mcp/terminal": false} {
		t.Setenv("ORBIT_MCP_URL", url)
		if _, err := openHub(link.Places{}); (err == nil) != ok {
			t.Errorf("%s: %v", url, err)
		}
	}
}

func TestAppFlag(t *testing.T) {
	app, rest, err := appFlag([]string{"--app", "herdr", "orbit/kanban_boards", "{}"})
	if app != "herdr" || strings.Join(rest, " ") != "orbit/kanban_boards {}" || err != nil {
		t.Errorf("%q %q %v", app, rest, err)
	}
	for _, args := range [][]string{{"--app"}, {"--app", ""}, {"--app", "a", "--app", "b"}} {
		if _, _, err := appFlag(args); err == nil {
			t.Error(args)
		}
	}
}
