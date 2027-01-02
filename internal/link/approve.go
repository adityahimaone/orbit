package link

// The tool server of one run, and asking the owner while it goes on. Claude Code calls a tool of ours when it would need a
// yes (--permission-prompt-tool). That tool is this program again, speaking MCP on standard
// input and output, and it passes the question to the runner over the loopback address. Orbit
// shows it, and only Orbit's answer lets the call through. No answer in time means no.

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	askWait = 10 * time.Minute
	// An input longer than this can not be read whole by the owner, so it is refused.
	maxAsk   = 4000
	maxAsked = 100
	askEnv   = "ORBIT_APPROVE_URL"
	tokenEnv = "ORBIT_APPROVE_TOKEN"
	// Set to "1" when the server also offers the tool that asks the owner.
	asksEnv = "ORBIT_APPROVE_ASK"
)

// noAnswer is said when the question did not get through.
const noAnswer = "Orbit could not ask the owner."

type decision struct {
	Allow  bool   `json:"allow"`
	Reason string `json:"reason,omitempty"`
}

// gate holds the questions of one run.
type gate struct {
	ctx     context.Context
	say     func(Event)
	wait    time.Duration
	token   string
	url     string
	config  string // the MCP configuration file
	server  *http.Server
	pending map[string]chan string
	always  map[string]bool // what the owner allowed for the rest of the run
	asked   int
	ask     bool // whether the harness may ask, or only report progress
}

func randomHex() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// same is what "allow for this run" covers: the very same command, or else the same tool.
func same(tool string, input map[string]any) string {
	if c, ok := input["command"].(string); ok {
		return tool + "\x00" + c
	}
	return tool
}

// openGate listens on the loopback address for the tool server of one run. ask lets the
// server pass the owner a question.
func (r *Runner) openGate(ctx context.Context, run string, ask bool, say func(Event)) (*gate, error) {
	var l net.Listener
	var err error
	token := randomHex()
	// A session in Herdr that outlived orbit-link still calls the address it was given.
	if a, ok := r.recall(run); ok && a.Gate != "" {
		if l, err = net.Listen("tcp", a.Gate); err == nil {
			token = a.Token
		}
	}
	if l == nil {
		l, err = net.Listen("tcp", "127.0.0.1:0")
	}
	if err != nil {
		return nil, err
	}
	g := &gate{ask: ask, ctx: ctx, say: say, wait: askWait, token: token, url: "http://" + l.Addr().String(), pending: map[string]chan string{}, always: map[string]bool{}}
	g.server = &http.Server{ReadHeaderTimeout: 10 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.Method != http.MethodPost || req.Header.Get("Authorization") != "Bearer "+g.token {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		if req.URL.Path == "/progress" {
			b, _ := io.ReadAll(io.LimitReader(req.Body, 64<<10))
			if steps := progressSteps(b); steps != nil {
				g.say(Event{Kind: "plan", Steps: steps})
				_ = json.NewEncoder(w).Encode(decision{Allow: true})
				return
			}
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if !g.ask {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		var q struct {
			Tool  string         `json:"tool_name"`
			Input map[string]any `json:"input"`
		}
		if json.NewDecoder(io.LimitReader(req.Body, 1<<20)).Decode(&q) != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		d := r.decide(req.Context(), g, q.Tool, q.Input)
		// Ending is not a no: without an answer the dialog of the terminal decides.
		if !d.Allow && r.leaving() {
			panic(http.ErrAbortHandler)
		}
		_ = json.NewEncoder(w).Encode(d)
	})}
	go func() { _ = g.server.Serve(l) }()
	g.config = filepath.Join(r.dir, run+".mcp.json")
	r.mu.Lock()
	defer r.mu.Unlock()
	r.gates[run] = g
	return g, nil
}

func (r *Runner) closeGate(run string, g *gate) {
	r.mu.Lock()
	delete(r.gates, run)
	r.mu.Unlock()
	_ = os.Remove(g.config)
	_ = os.Remove(strings.TrimSuffix(g.config, ".mcp.json") + ".settings.json")
	_ = g.server.Close()
}

// decide asks the owner and waits.
func (r *Runner) decide(ctx context.Context, g *gate, tool string, input map[string]any) decision {
	shown := string(raw(input))
	if c, ok := input["command"].(string); ok {
		shown = c
	}
	r.mu.Lock()
	key := same(tool, input)
	switch {
	case g.always[key]:
		r.mu.Unlock()
		return decision{Allow: true}
	case len(shown) > maxAsk:
		r.mu.Unlock()
		return decision{Reason: "Too long for the owner to check. Do it in smaller steps."}
	case g.asked >= maxAsked:
		r.mu.Unlock()
		return decision{Reason: "Too many questions in one run."}
	}
	g.asked++
	id, answer := "a_"+randomHex()[:12], make(chan string, 1)
	g.pending[id] = answer
	r.mu.Unlock()
	g.say(Event{Kind: "ask", Ask: id, Tool: cut(tool, 100), Text: shown})

	d := "deny"
	select {
	case d = <-answer:
	case <-time.After(g.wait):
	case <-ctx.Done():
	case <-g.ctx.Done():
	}
	r.mu.Lock()
	delete(g.pending, id)
	if d == "run" {
		g.always[key] = true
	}
	r.mu.Unlock()
	ok := d == "once" || d == "run"
	g.say(Event{Kind: "answered", Ask: id, OK: ok})
	if ok {
		return decision{Allow: true}
	}
	return decision{Reason: "The owner did not allow this."}
}

// Answer is the owner's word on a question: once, run or deny.
func (r *Runner) Answer(run, ask, d string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	g := r.gates[run]
	if g == nil || g.pending[ask] == nil {
		return
	}
	select {
	case g.pending[ask] <- d:
	default:
	}
}

// ApprovePrompt is the MCP server a harness starts: a tool that reports progress, and for
// Claude Code one that asks the owner.
func ApprovePrompt(ctx context.Context, in io.Reader, out io.Writer) error {
	url, token := os.Getenv(askEnv), os.Getenv(tokenEnv)
	lines := bufio.NewScanner(in)
	lines.Buffer(make([]byte, 64*1024), 2<<20)
	for lines.Scan() {
		var m struct {
			ID     json.RawMessage `json:"id"`
			Method string          `json:"method"`
			Params struct {
				Protocol  string          `json:"protocolVersion"`
				Name      string          `json:"name"`
				Arguments json.RawMessage `json:"arguments"`
			} `json:"params"`
		}
		if json.Unmarshal(lines.Bytes(), &m) != nil || m.ID == nil {
			continue
		}
		reply := map[string]any{"jsonrpc": "2.0", "id": m.ID}
		switch m.Method {
		case "initialize":
			reply["result"] = map[string]any{"protocolVersion": m.Params.Protocol, "capabilities": map[string]any{"tools": map[string]any{}}, "serverInfo": map[string]any{"name": "orbit", "version": Version}}
		case "tools/list":
			tools := []any{progressTool}
			if os.Getenv(asksEnv) == "1" {
				tools = append(tools, map[string]any{"name": "approve", "description": "Asks the owner whether a tool may run.", "inputSchema": map[string]any{"type": "object"}})
			}
			reply["result"] = map[string]any{"tools": tools}
		case "tools/call":
			var said string
			if m.Params.Name == "progress" {
				said = report(ctx, url+"/progress", token, m.Params.Arguments)
			} else {
				said = string(raw(verdict(ctx, url, token, m.Params.Arguments)))
			}
			reply["result"] = map[string]any{"content": []any{map[string]any{"type": "text", "text": said}}}
		case "ping":
			reply["result"] = map[string]any{}
		default:
			reply["error"] = map[string]any{"code": -32601, "message": "not supported"}
		}
		if _, err := out.Write(append(raw(reply), '\n')); err != nil {
			return err
		}
	}
	return lines.Err()
}

// report passes the steps on. A failure is only said: the work goes on without them.
func report(ctx context.Context, url, token string, args json.RawMessage) string {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(args))
	if err == nil {
		req.Header.Set("Authorization", "Bearer "+token)
		var res *http.Response
		if res, err = (&http.Client{Transport: &http.Transport{Proxy: nil}}).Do(req); err == nil {
			defer res.Body.Close()
			if res.StatusCode == http.StatusOK {
				return "Shown to the owner."
			}
		}
	}
	return "Not shown. Go on with the task."
}

// verdict passes the question on and words the answer as Claude Code expects it. Anything that
// goes wrong is a no.
func verdict(ctx context.Context, url, token string, args json.RawMessage) map[string]any {
	no := map[string]any{"behavior": "deny", "message": noAnswer}
	var q struct {
		Input map[string]any `json:"input"`
	}
	if json.Unmarshal(args, &q) != nil {
		return no
	}
	ctx, cancel := context.WithTimeout(ctx, askWait+time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(args))
	if err != nil {
		return no
	}
	req.Header.Set("Authorization", "Bearer "+token)
	// The address is this computer's own; a proxy from the environment has no part in it.
	res, err := (&http.Client{Transport: &http.Transport{Proxy: nil}}).Do(req)
	if err != nil {
		return no
	}
	defer res.Body.Close()
	var d decision
	if res.StatusCode != http.StatusOK || json.NewDecoder(res.Body).Decode(&d) != nil {
		return no
	}
	if !d.Allow {
		no["message"] = d.Reason
		return no
	}
	if q.Input == nil {
		q.Input = map[string]any{}
	}
	return map[string]any{"behavior": "allow", "updatedInput": q.Input}
}
