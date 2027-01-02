package link

// Progress over MCP. A harness that can take a tool server for one run gets one with a
// `progress` tool, so that the card shows its plan and how far it is, whichever harness it is.
// The server is the same one that asks the owner, see approve.go.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// The name of the server for one run. Not "orbit": a harness may have one of that name.
const runServer = "orbit-run"

const tellProgress = "Keep the owner informed with the `progress` tool of the orbit-run MCP server: send your whole plan as steps before you start, and send the whole list again as each step starts and ends. Do not wait for an answer."

// agyPlugin is where Antigravity looks for a tool server of one folder.
const agyPlugin = ".agents/plugins/" + runServer

var stepStates = []string{"pending", "in_progress", "completed"}

// progressSteps reads the arguments of the progress tool.
func progressSteps(args json.RawMessage) []Step {
	var a struct {
		Steps []struct {
			Title  string `json:"title"`
			Status string `json:"status"`
		} `json:"steps"`
	}
	if json.Unmarshal(args, &a) != nil {
		return nil
	}
	var out []Step
	for _, s := range a.Steps {
		title := strings.TrimSpace(s.Title)
		if title == "" || len(out) == 30 {
			continue
		}
		if !slices.Contains(stepStates, s.Status) {
			s.Status = "pending"
		}
		out = append(out, Step{Text: cut(title, 300), State: s.Status})
	}
	return out
}

var progressTool = map[string]any{
	"name":        "progress",
	"description": "Shows the owner your plan and how far you are. Send the whole list every time.",
	"inputSchema": map[string]any{"type": "object", "required": []string{"steps"}, "properties": map[string]any{"steps": map[string]any{
		"type": "array", "items": map[string]any{"type": "object", "required": []string{"title", "status"}, "properties": map[string]any{
			"title": map[string]any{"type": "string"}, "status": map[string]any{"type": "string", "enum": stepStates},
		}},
	}}},
}

// attachTools writes what makes the harness start the gate's tool server, and says which
// options and variables that takes. cleanup removes what was put into the folder.
func attachTools(s Spec, w Workspace, g *gate, dir string, command []string) (args, env []string, cleanup func(), ok bool) {
	cleanup = func() {}
	// The token opens one loopback door for one run: to show progress, or to ask the owner.
	vars := map[string]string{askEnv: g.url, tokenEnv: g.token}
	env = []string{askEnv + "=" + g.url, tokenEnv + "=" + g.token}
	if g.ask {
		vars[asksEnv] = "1"
	}
	server := map[string]any{"type": "stdio", "command": command[0], "args": command[1:], "env": vars}
	switch s.Harness {
	case "claude":
		args = []string{"--mcp-config", g.config}
		if w.Permission != "full" {
			args = append(args, "--allowedTools", "mcp__"+runServer+"__progress")
		}
		if g.ask && s.Engine == engineHerdr {
			hook, err := herdrAsks(strings.TrimSuffix(g.config, ".mcp.json")+".settings.json", command)
			if err != nil {
				return nil, nil, cleanup, false
			}
			args = append(args, hook...)
		} else if g.ask {
			args = append(args, "--permission-prompt-tool", "mcp__"+runServer+"__approve")
		} else {
			env = nil
		}
		return args, env, cleanup, os.WriteFile(g.config, raw(map[string]any{"mcpServers": map[string]any{runServer: server}}), 0o600) == nil
	case "agy":
		plugin := filepath.Join(dir, filepath.FromSlash(agyPlugin))
		if _, err := os.Lstat(plugin); err == nil {
			return nil, nil, cleanup, false // not ours to change
		}
		// What did not exist before is removed again.
		var made []string
		for d := plugin; d != dir; d = filepath.Dir(d) {
			if _, err := os.Lstat(d); err != nil {
				made = append(made, d)
			}
		}
		cleanup = func() {
			_ = os.RemoveAll(plugin)
			for _, d := range made {
				_ = os.Remove(d) // only when empty
			}
		}
		delete(server, "type")
		err := os.MkdirAll(plugin, 0o700)
		if err == nil {
			err = os.WriteFile(filepath.Join(plugin, "plugin.json"), raw(map[string]any{"name": runServer}), 0o600)
		}
		if err == nil {
			err = os.WriteFile(filepath.Join(plugin, "mcp_config.json"), raw(map[string]any{"mcpServers": map[string]any{runServer: server}}), 0o600)
		}
		return nil, env, cleanup, err == nil
	case "dsh":
		// A patch of its profile. JSON is YAML too, so nothing has to be quoted by hand.
		patch := []any{map[string]any{"insert": []any{map[string]any{
			"id": runServer, "name": "@deepseek-ai/dsh-mcp-client",
			"config": map[string]any{"serverName": runServer, "transport": "stdio", "command": command[0], "args": command[1:], "env": vars},
		}}}}
		return []string{"--patch", g.config}, env, cleanup, os.WriteFile(g.config, raw(patch), 0o600) == nil
	}
	return nil, nil, cleanup, false
}
