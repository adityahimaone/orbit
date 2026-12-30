package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
	"unicode"

	"github.com/adityahimaone/orbit/internal/link"
)

// hub is one agent's address in Orbit. The terminal is an agent like any other: the same
// rules, approvals and log apply to it.
type hub struct {
	URL, Token, AccessID, AccessSecret string
	// send is set for an app of this computer, which has no token.
	send func(message []byte) (status int, body []byte, err error)
}

// openApp reaches the hub for an app. The orbit-link that runs does the sending; on a server
// without one, this program signs with the key itself.
func openApp(p link.Places, app string) (hub, error) {
	if !link.ValidApp(app) {
		return hub{}, errors.New("--app takes a short name such as herdr")
	}
	if p.Desk != "" {
		if _, err := os.Stat(p.Desk); err == nil || link.Desktop {
			return hub{send: func(m []byte) (int, []byte, error) { return link.AskDesk(p.Desk, app, m) }}, nil
		}
	}
	v := map[string]string{}
	store := link.Store(p)
	for _, n := range []string{link.OrbitURL, link.AccessID, link.AccessSecret} {
		if v[n] = os.Getenv(n); v[n] == "" {
			v[n], _, _ = store.Get(n)
		}
	}
	u, err := url.Parse(link.Address(v[link.OrbitURL]))
	local := err == nil && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1")
	if err != nil || u.Hostname() == "" || (u.Scheme != "https" && !(u.Scheme == "http" && local)) {
		return hub{}, errors.New("set ORBIT_URL to the https address of Orbit")
	}
	if _, err := os.Stat(p.Key); err != nil {
		return hub{}, errors.New("this computer has no key yet: run orbit-link setup, then add it in Orbit")
	}
	key, err := link.Key(p.Key)
	if err != nil {
		return hub{}, err
	}
	h := link.Hub{Origin: u.Scheme + "://" + u.Host, AccessClientID: v[link.AccessID], AccessSecret: v[link.AccessSecret], Key: key}
	return hub{send: func(m []byte) (int, []byte, error) { return h.Post(context.Background(), app, m, time.Now()) }}, nil
}

func openHub(p link.Places) (hub, error) {
	var h hub
	store := link.Store(p)
	var missing []string
	for _, f := range []struct {
		name string
		to   *string
	}{{"ORBIT_MCP_URL", &h.URL}, {"ORBIT_MCP_TOKEN", &h.Token}, {"ORBIT_MCP_ACCESS_ID", &h.AccessID}, {"ORBIT_MCP_ACCESS_SECRET", &h.AccessSecret}} {
		if *f.to = os.Getenv(f.name); *f.to != "" {
			continue
		}
		// Without a store, as on a server, the variables are the only place.
		v, ok, err := store.Get(f.name)
		if err != nil && link.Desktop {
			return h, err
		}
		if !ok {
			missing = append(missing, f.name)
		}
		*f.to = v
	}
	u, err := url.Parse(h.URL)
	local := err == nil && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1")
	if h.URL == "" || h.Token == "" || (!local && len(missing) > 0) {
		return h, fmt.Errorf("add an agent for this terminal in MCP hub > Agents, then save its values with orbit-link set NAME: %s", strings.Join(missing, ", "))
	}
	if err != nil || (u.Scheme != "https" && !(u.Scheme == "http" && local)) {
		return h, errors.New("ORBIT_MCP_URL must be the https address of the agent")
	}
	return h, nil
}

// Access answers with a redirect to its sign-in page, which must not receive the token.
var hubClient = &http.Client{Timeout: 60 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

// run uses one of the hub's own tools and returns its text. failed is true when the tool said so.
func (h hub) run(tool string, args map[string]any) (text string, failed bool, err error) {
	b, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": map[string]any{"name": tool, "arguments": args}})
	if err != nil {
		return "", false, err
	}
	send := h.send
	if send == nil {
		send = h.post
	}
	status, answer, err := send(b)
	if err != nil {
		return "", false, err
	}
	var reply struct {
		Error  *struct{ Message string }
		Result *struct {
			IsError bool `json:"isError"`
			Content []struct{ Type, Text string }
		}
	}
	if err := json.Unmarshal(answer, &reply); err != nil || (reply.Error == nil && reply.Result == nil) {
		return "", false, fmt.Errorf("Orbit answered with status %d and no result. Check the Access token and the address", status)
	}
	if reply.Error != nil {
		return "", false, errors.New(clean(reply.Error.Message))
	}
	var parts []string
	for _, c := range reply.Result.Content {
		if c.Type == "text" {
			parts = append(parts, c.Text)
		} else {
			parts = append(parts, "["+c.Type+"]")
		}
	}
	return strings.Join(parts, "\n"), reply.Result.IsError, nil
}

// post sends a request with the token of an agent.
func (h hub) post(b []byte) (int, []byte, error) {
	req, err := http.NewRequest(http.MethodPost, h.URL, bytes.NewReader(b))
	if err != nil {
		return 0, nil, errors.New("ORBIT_MCP_URL is not an address")
	}
	for k, v := range map[string]string{"Content-Type": "application/json", "Accept": "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25",
		"Authorization": "Bearer " + h.Token, "CF-Access-Client-Id": h.AccessID, "CF-Access-Client-Secret": h.AccessSecret} {
		if v != "" {
			req.Header.Set(k, v)
		}
	}
	res, err := hubClient.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	return res.StatusCode, body, err
}

// clean keeps text of another server from controlling the terminal.
func clean(s string) string {
	return strings.Map(func(r rune) rune {
		if r == '\n' || r == '\t' || unicode.IsPrint(r) {
			return r
		}
		return '?'
	}, s)
}

const callHelp = "for example: orbit-link call studio/list_boards '{\"limit\": 5}'. Use - to read the input from stdin"

// appFlag takes "--app NAME" out of the arguments, wherever it stands.
func appFlag(args []string) (app string, rest []string, err error) {
	for i := 0; i < len(args); i++ {
		if args[i] != "--app" {
			rest = append(rest, args[i])
			continue
		}
		if i+1 >= len(args) || args[i+1] == "" || app != "" {
			return "", nil, errors.New("--app takes one name, for example --app herdr")
		}
		app = args[i+1]
		i++
	}
	return app, rest, nil
}

// useHub runs "tools", "describe", "call" and "resume". The result goes to stdout as it is
// when that is a file or a pipe.
func useHub(p link.Places, command string, args []string) error {
	app, args, err := appFlag(args)
	if err != nil {
		return err
	}
	tool, input := command, map[string]any{}
	switch command {
	case "tools":
		tool, input["query"], input["limit"] = "search", strings.Join(args, " "), 50
	case "describe", "resume":
		if len(args) != 1 {
			return fmt.Errorf("orbit-link %s needs one name", command)
		}
		input[map[string]string{"describe": "tool", "resume": "approval"}[command]] = args[0]
	case "call":
		if len(args) < 1 || len(args) > 2 {
			return errors.New(callHelp)
		}
		given := map[string]any{}
		if len(args) == 2 {
			b := []byte(args[1])
			if args[1] == "-" {
				var err error
				if b, err = io.ReadAll(io.LimitReader(os.Stdin, 256<<10)); err != nil {
					return err
				}
			}
			// Numbers stay as they were typed.
			d := json.NewDecoder(bytes.NewReader(b))
			d.UseNumber()
			if d.Decode(&given) != nil || given == nil || d.More() {
				return errors.New("the input must be one JSON object, " + callHelp)
			}
		}
		input["tool"], input["arguments"] = args[0], given
	}
	var h hub
	if app != "" {
		// An app never falls back to the token of another connection.
		h, err = openApp(p, app)
	} else {
		h, err = openHub(p)
	}
	if err != nil {
		return err
	}
	text, failed, err := h.run(tool, input)
	if err != nil {
		return err
	}
	if s, err := os.Stdout.Stat(); err == nil && s.Mode()&os.ModeCharDevice != 0 {
		text = clean(pretty(text))
	}
	if command == "tools" && !failed {
		text = listing(text)
	}
	if failed {
		return errors.New(clean(text))
	}
	fmt.Println(text)
	var waits struct{ Status, Approval, Link string }
	if command == "call" && json.Unmarshal([]byte(text), &waits) == nil && waits.Status == "needs_approval" {
		if app != "" {
			waits.Approval += " --app " + app
		}
		fmt.Fprintf(os.Stderr, "\nNot run yet. Approve it at %s\nThen: orbit-link resume %s\n", clean(waits.Link), clean(waits.Approval))
		os.Exit(3)
	}
	return nil
}

func pretty(text string) string {
	var out bytes.Buffer
	if json.Indent(&out, []byte(text), "", "  ") != nil {
		return text
	}
	return out.String()
}

// listing shows one tool per line.
func listing(text string) string {
	var found struct {
		Total int
		Tools []struct{ Tool, Input, Rule, Description string }
	}
	if json.Unmarshal([]byte(text), &found) != nil {
		return clean(text)
	}
	var b strings.Builder
	for _, t := range found.Tools {
		about, _, _ := strings.Cut(t.Description, "\n")
		fmt.Fprintf(&b, "%s %s\n    %s. %s\n", t.Tool, t.Input, t.Rule, about)
	}
	fmt.Fprintf(&b, "%d of %d tools", len(found.Tools), found.Total)
	return clean(b.String())
}
