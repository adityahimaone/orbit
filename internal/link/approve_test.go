//go:build unix

package link

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"
)

// asks sends one question through the MCP tool, the way Claude Code does.
func asks(t *testing.T, g *gate, command string) string {
	t.Helper()
	t.Setenv(askEnv, g.url)
	t.Setenv(tokenEnv, g.token)
	in := `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"approve","arguments":{"tool_name":"Bash","input":{"command":` + string(raw(command)) + `}}}}` + "\n"
	var out bytes.Buffer
	if err := ApprovePrompt(context.Background(), strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	var m struct {
		Result struct{ Content []struct{ Text string } }
	}
	if json.Unmarshal(out.Bytes(), &m) != nil || len(m.Result.Content) != 1 {
		t.Fatal(out.String())
	}
	return m.Result.Content[0].Text
}

func TestApproval(t *testing.T) {
	r, _ := runner(t, Runs{})
	seen := make(chan Event, 10)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	g, err := r.openGate(ctx, "r_aaaaaaaaaaa", true, func(e Event) { seen <- e })
	if err != nil {
		t.Fatal(err)
	}
	defer r.closeGate("r_aaaaaaaaaaa", g)
	if _, _, _, ok := attachTools(Spec{Harness: "claude"}, Workspace{}, g, t.TempDir(), []string{"orbit-link", "approve-prompt"}); !ok {
		t.Fatal("no configuration")
	}
	if st, err := os.Stat(g.config); err != nil || st.Mode().Perm() != 0o600 {
		t.Fatal("the configuration holds a token", err)
	}
	answer := func(d string) {
		e := <-seen
		if e.Kind != "ask" || e.Tool != "Bash" {
			t.Errorf("%+v", e)
		}
		r.Answer("r_aaaaaaaaaaa", e.Ask, d)
		<-seen // answered
	}
	for _, c := range []struct{ decision, command, want string }{
		{"deny", "rm -rf x", `"behavior":"deny"`},
		{"once", "ls", `"behavior":"allow"`},
		{"anything else", "ls", `"behavior":"deny"`},
		{"run", "go test", `"behavior":"allow"`},
	} {
		go answer(c.decision)
		if got := asks(t, g, c.command); !strings.Contains(got, c.want) {
			t.Fatal(c.decision, got)
		}
	}
	// Allowed for the run: the same command asks no more, another one does.
	if got := asks(t, g, "go test"); !strings.Contains(got, "allow") {
		t.Fatal(got)
	}
	// Too long to read whole, and no answer in time, are both a no.
	if got := asks(t, g, strings.Repeat("a", maxAsk+1)); !strings.Contains(got, "deny") {
		t.Fatal(got)
	}
	g.wait = 20 * time.Millisecond
	if got := asks(t, g, "go test ./..."); !strings.Contains(got, "deny") {
		t.Fatal(got)
	}
	args := json.RawMessage(`{"tool_name":"Bash","input":{"command":"go test"}}`)
	if got := string(raw(verdict(ctx, g.url, "wrong", args))); !strings.Contains(got, "deny") {
		t.Fatal("a wrong token was let in", got)
	}
}

func TestProgressTool(t *testing.T) {
	r, _ := runner(t, Runs{})
	seen := make(chan Event, 2)
	g, err := r.openGate(context.Background(), "r_bbbbbbbbbbb", false, func(e Event) { seen <- e })
	if err != nil {
		t.Fatal(err)
	}
	defer r.closeGate("r_bbbbbbbbbbb", g)
	t.Setenv(askEnv, g.url)
	t.Setenv(tokenEnv, g.token)
	in := `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"progress","arguments":{"steps":[{"title":"read","status":"completed"},{"title":"write","status":"odd"}]}}}` + "\n" +
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}` + "\n"
	var out bytes.Buffer
	if err := ApprovePrompt(context.Background(), strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	e := <-seen
	if e.Kind != "plan" || len(e.Steps) != 2 || e.Steps[1].State != "pending" || !strings.Contains(out.String(), "Shown") || strings.Contains(out.String(), `"approve"`) {
		t.Fatalf("%+v %s", e, out.String())
	}
	// A run that may not ask can not ask.
	if got := string(raw(verdict(context.Background(), g.url, g.token, json.RawMessage(`{"tool_name":"Bash","input":{}}`)))); !strings.Contains(got, "deny") {
		t.Fatal(got)
	}
	for _, h := range []string{"agy", "dsh"} {
		dir := t.TempDir()
		_, env, cleanup, ok := attachTools(Spec{Harness: h}, Workspace{}, g, dir, []string{"orbit-link", "approve-prompt"})
		if !ok || len(env) != 2 {
			t.Fatal(h)
		}
		cleanup()
		if left, _ := os.ReadDir(dir); len(left) != 0 {
			t.Fatal(h, "left files", left)
		}
	}
}
