package link

import (
	"bytes"
	"encoding/json"
	"regexp"
	"strings"
)

// reader turns the output of one harness into events. result says how it ended, and whether
// the harness said so itself.
type reader interface {
	line([]byte)
	result() (Event, bool)
}

var questionRe = regexp.MustCompile("(?s)```question[ \t]*\n(.*?)\n[ \t]*```")

// question finds the last question block of an answer. Orbit asks for this form in the task,
// so nothing is guessed from ordinary sentences.
func question(text string) (string, []string) {
	all := questionRe.FindAllStringSubmatch(text, -1)
	if len(all) == 0 {
		return "", nil
	}
	var q struct {
		Question string   `json:"question"`
		Options  []string `json:"options"`
	}
	if json.Unmarshal([]byte(all[len(all)-1][1]), &q) != nil || strings.TrimSpace(q.Question) == "" {
		return "", nil
	}
	var options []string
	for _, o := range q.Options {
		if o = strings.TrimSpace(o); o != "" && len(options) < 6 {
			options = append(options, cut(o, 300))
		}
	}
	return cut(strings.TrimSpace(q.Question), 2000), options
}

// ending builds the last event from the answer of a harness.
func ending(ok bool, code, session, answer string, denied []string) Event {
	e := Event{OK: ok, Code: code, Session: session, Text: cut(answer, 8000), Denied: denied}
	if ok {
		e.Question, e.Options = question(answer)
	}
	return e
}

// claudeReader reads the stream-json of Claude Code. Kinds it does not know are skipped.
type claudeReader struct {
	emit    func(Event)
	end     Event
	seen    bool
	refused bool // not signed in
}

type claudeLine struct {
	Type    string  `json:"type"`
	Parent  *string `json:"parent_tool_use_id"` // set for the work of a helper agent
	Session string  `json:"session_id"`
	Error   string  `json:"error"`
	Event   struct {
		Type  string `json:"type"`
		Delta struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"delta"`
		Block struct {
			Type string `json:"type"`
		} `json:"content_block"`
	} `json:"event"`
	Message struct {
		Content json.RawMessage `json:"content"`
	} `json:"message"`
	Turns   int     `json:"num_turns"`
	Cost    float64 `json:"total_cost_usd"`
	Usage   tokens  `json:"usage"`
	IsError bool    `json:"is_error"`
	Result  string  `json:"result"`
	Subtype string  `json:"subtype"`
	Denials []struct {
		Tool  string         `json:"tool_name"`
		Input map[string]any `json:"tool_input"`
	} `json:"permission_denials"`
}

func (r *claudeReader) result() (Event, bool) { return r.end, r.seen }

func (r *claudeReader) line(b []byte) {
	var m claudeLine
	if json.Unmarshal(bytes.TrimSpace(b), &m) != nil {
		return
	}
	switch m.Type {
	case "stream_event":
		if m.Parent != nil {
			return
		}
		if m.Event.Type == "content_block_delta" && m.Event.Delta.Type == "text_delta" {
			r.emit(Event{Kind: "text", Text: m.Event.Delta.Text})
		}
		if m.Event.Type == "content_block_start" && m.Event.Block.Type == "text" {
			r.emit(Event{Kind: "text", Text: "\n"})
		}
	case "assistant":
		if m.Error == "authentication_failed" {
			r.refused = true
		}
		var blocks []struct {
			Type  string         `json:"type"`
			Name  string         `json:"name"`
			Input map[string]any `json:"input"`
		}
		if json.Unmarshal(m.Message.Content, &blocks) != nil {
			return
		}
		for _, c := range blocks {
			if c.Type == "tool_use" && c.Name == "TodoWrite" && m.Parent == nil {
				if list := steps(c.Input["todos"]); list != nil {
					r.emit(Event{Kind: "plan", Steps: list})
					continue
				}
			}
			if c.Type == "tool_use" {
				r.emit(Event{Kind: "tool", Tool: c.Name, Text: about(c.Input)})
			}
		}
	case "result":
		r.seen = true
		code := ""
		switch {
		case !m.IsError:
		case r.refused:
			code = "auth"
		case m.Subtype == "error_max_turns":
			code = "max_turns"
		default:
			code = "failed"
		}
		var denied []string
		for _, d := range m.Denials {
			if len(denied) < 20 {
				denied = append(denied, strings.TrimSpace(d.Tool+" "+about(d.Input)))
			}
		}
		r.end = ending(!m.IsError, code, m.Session, m.Result, denied)
		r.end.Usage = m.Usage.usage(m.Turns, m.Cost)
	}
}

// cmdReader reads `cmd -p --output-format json` of Command Code: events, then one result.
type cmdReader struct {
	emit   func(Event)
	end    Event
	seen   bool
	denied []string
}

func (r *cmdReader) result() (Event, bool) { return r.end, r.seen }

func (r *cmdReader) line(b []byte) {
	var m struct {
		Type  string `json:"type"`
		Event struct {
			Type  string         `json:"type"`
			Delta string         `json:"delta"`
			Tool  string         `json:"toolName"`
			Input map[string]any `json:"input"`
		} `json:"event"`
		Subtype   string `json:"subtype"`
		SessionID string `json:"sessionId"`
		FinalText string `json:"finalText"`
		Error     string `json:"error"`
	}
	if json.Unmarshal(bytes.TrimSpace(b), &m) != nil {
		return
	}
	switch {
	case m.Type == "event" && m.Event.Type == "text_delta":
		r.emit(Event{Kind: "text", Text: m.Event.Delta})
	case m.Type == "event" && m.Event.Type == "tool_queued":
		r.emit(Event{Kind: "tool", Tool: m.Event.Tool, Text: about(m.Event.Input)})
	case m.Type == "event" && m.Event.Type == "tool_denied":
		if len(r.denied) < 20 {
			r.denied = append(r.denied, m.Event.Tool)
		}
	case m.Type == "result":
		r.seen = true
		ok := m.Subtype == "success"
		answer, code := m.FinalText, ""
		if !ok {
			code = "failed"
			if answer == "" {
				answer = m.Error
			}
		}
		r.end = ending(ok, code, m.SessionID, answer, r.denied)
	}
}

// dshReader reads `dsh --profile headless --json`.
type dshReader struct {
	emit    func(Event)
	end     Event
	seen    bool
	session string
}

func (r *dshReader) result() (Event, bool) { return r.end, r.seen }

func (r *dshReader) line(b []byte) {
	var m struct {
		Type    string         `json:"type"`
		Session string         `json:"sessionId"`
		Text    string         `json:"text"`
		Tool    string         `json:"tool"`
		Input   map[string]any `json:"input"`
		Message string         `json:"message"`
		Reason  *struct {
			Kind  string `json:"kind"`
			Error struct {
				Message string `json:"message"`
				Code    string `json:"code"`
			} `json:"error"`
		} `json:"reason"`
	}
	if json.Unmarshal(bytes.TrimSpace(b), &m) != nil {
		return
	}
	switch m.Type {
	case "session":
		r.session = m.Session
	case "text":
		r.emit(Event{Kind: "text", Text: m.Text + "\n"})
	case "tool_call":
		r.emit(Event{Kind: "tool", Tool: m.Tool, Text: about(m.Input)})
	case "error":
		r.seen = true
		r.end = ending(false, "failed", r.session, m.Message, nil)
	case "final":
		r.seen = true
		ok := m.Reason == nil || m.Reason.Kind == "completed"
		answer, code := m.Text, ""
		if !ok {
			code = "failed"
			if m.Reason.Error.Code == "MISSING_CREDENTIAL" {
				code = "auth"
			}
			if answer == "" {
				answer = m.Reason.Error.Message
			}
		}
		r.end = ending(ok, code, r.session, answer, nil)
	}
}

// agyReader reads the stream-json of Antigravity CLI.
type agyReader struct {
	emit    func(Event)
	end     Event
	seen    bool
	session string
	tools   map[int]bool // steps already told
}

func (r *agyReader) result() (Event, bool) { return r.end, r.seen }

func (r *agyReader) line(b []byte) {
	var m struct {
		Event        string `json:"event"`
		Conversation string `json:"conversation_id"`
		Step         struct {
			Index int    `json:"step_index"`
			Type  string `json:"step_type"`
			Tool  string `json:"tool_name"`
			Delta string `json:"text_delta"`
			Info  *struct {
				Name       string         `json:"name"`
				Parameters map[string]any `json:"parameters"`
			} `json:"tool_info"`
		} `json:"step_update"`
		Result struct {
			Conversation string `json:"conversation_id"`
			Status       string `json:"status"`
			Response     string `json:"response"`
			Error        string `json:"error"`
			Turns        int    `json:"num_turns"`
			Usage        tokens `json:"usage"`
		} `json:"result"`
	}
	if json.Unmarshal(bytes.TrimSpace(b), &m) != nil {
		return
	}
	switch m.Event {
	case "init":
		r.session = m.Conversation
	case "step_update":
		s := m.Step
		switch {
		case s.Type == "agent_response" && s.Delta != "":
			r.emit(Event{Kind: "text", Text: s.Delta})
		case s.Type == "tool" && !r.tools[s.Index]:
			name, args := s.Tool, map[string]any(nil)
			if s.Info != nil {
				args = s.Info.Parameters
				if name == "" {
					name = s.Info.Name
				}
			}
			// The first update of a step may not say the tool yet.
			if name == "" {
				return
			}
			if r.tools == nil {
				r.tools = map[int]bool{}
			}
			r.tools[s.Index] = true
			r.emit(Event{Kind: "tool", Tool: name, Text: about(args)})
		}
	case "result":
		r.seen = true
		res := m.Result
		if res.Conversation != "" {
			r.session = res.Conversation
		}
		ok := res.Status == "SUCCESS"
		answer, code := res.Response, ""
		if !ok {
			code = "failed"
			if res.Status == "CANCELED" || res.Status == "INTERRUPTED" {
				code = "interrupted"
			}
			if res.Error != "" {
				answer = res.Error
			}
		}
		r.end = ending(ok, code, r.session, answer, nil)
		r.end.Usage = res.Usage.usage(res.Turns, 0)
	}
}

// tokens as Claude Code and Antigravity count them. What was read from a cache counts as input.
type tokens struct {
	In      int `json:"input_tokens"`
	Out     int `json:"output_tokens"`
	Created int `json:"cache_creation_input_tokens"`
	Read    int `json:"cache_read_input_tokens"`
}

func (t tokens) usage(turns int, cost float64) *Usage {
	u := Usage{In: t.In + t.Created + t.Read, Out: t.Out, Turns: turns, Cost: cost}
	if u == (Usage{}) {
		return nil
	}
	return &u
}

// steps reads the list of a TodoWrite call.
func steps(v any) []Step {
	var list []struct {
		Content string `json:"content"`
		Status  string `json:"status"`
	}
	if json.Unmarshal(raw(v), &list) != nil {
		return nil
	}
	var out []Step
	for _, s := range list {
		if len(out) < 30 && strings.TrimSpace(s.Content) != "" {
			out = append(out, Step{Text: cut(s.Content, 300), State: s.Status})
		}
	}
	return out
}

// about is the one line that says what a tool was used on.
func about(input map[string]any) string {
	for _, k := range []string{"command", "CommandLine", "file_path", "filePath", "AbsolutePath", "TargetFile", "path", "Path", "pattern", "url", "query", "description"} {
		if v, ok := input[k].(string); ok && v != "" {
			return cut(v, 300)
		}
	}
	return ""
}

func cut(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return strings.ToValidUTF8(s[:max], "") + "…"
}
