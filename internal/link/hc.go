package link

// A small client for herdr-core ("hc"): one request, one answer, over its socket. What a run
// does with it is in herdrrun.go; herdr.go only listens.

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

type hcError struct {
	Message string `json:"message"`
	Data    struct {
		Kind string `json:"kind"`
	} `json:"data"`
}

func (e *hcError) Error() string { return "hc: " + e.Message }

// hc asks the running core one thing. It never starts one.
func hc(ctx context.Context, method string, params, into any) error {
	conn, err := dialHC(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	return hcAsk(ctx, conn, map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params}, into)
}

func hcAsk(ctx context.Context, conn net.Conn, what, into any) error {
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	if _, ok := ctx.Deadline(); !ok {
		_ = conn.SetDeadline(time.Now().Add(90 * time.Second))
	}
	if _, err := conn.Write(append(raw(what), '\n')); err != nil {
		return err
	}
	in := bufio.NewScanner(conn)
	in.Buffer(make([]byte, 64*1024), 16<<20)
	if !in.Scan() {
		return errors.New("hc did not answer")
	}
	var m struct {
		Result json.RawMessage `json:"result"`
		Error  *hcError        `json:"error"`
	}
	if err := json.Unmarshal(in.Bytes(), &m); err != nil {
		return err
	}
	if m.Error != nil {
		return m.Error
	}
	if into == nil {
		return nil
	}
	return json.Unmarshal(m.Result, into)
}

// hcBin is the program of the core, or "".
func hcBin() string {
	if p, err := exec.LookPath("hc"); err == nil {
		return p
	}
	home, _ := os.UserHomeDir()
	for _, p := range []string{filepath.Join(home, ".local", "bin", "hc"), "/opt/homebrew/bin/hc", "/usr/local/bin/hc"} {
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
	}
	return ""
}

// hcHere says whether this computer has Herdr, running or not.
func hcHere() bool {
	for _, p := range hcSockets() {
		if _, err := os.Stat(p); err == nil {
			return true
		}
	}
	return hcBin() != ""
}

// hcReady makes sure that a core answers, and starts the one that is installed when none does.
func hcReady(ctx context.Context, strip []string) bool {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	if hc(ctx, "server.status", struct{}{}, nil) == nil {
		return true
	}
	bin := hcBin()
	if bin == "" || os.Getenv("HC_SOCKET") != "" {
		return false
	}
	cmd := exec.CommandContext(ctx, bin, "server", "start", "--json")
	cmd.Env = harnessEnv(bin, strip)
	_ = cmd.Run()
	for ctx.Err() == nil {
		if hc(ctx, "server.status", struct{}{}, nil) == nil {
			return true
		}
		time.Sleep(200 * time.Millisecond)
	}
	return false
}

// herdrApp asks the open Herdr window to do something, such as naming a space. Without a
// window nothing happens, and nothing depends on it.
func herdrApp(ctx context.Context, command string, args map[string]any) {
	home, err := os.UserHomeDir()
	if err != nil {
		return
	}
	dir := os.Getenv("XDG_CONFIG_HOME")
	if dir == "" {
		dir = filepath.Join(home, ".config")
	}
	conn, err := (&net.Dialer{Timeout: time.Second}).DialContext(ctx, "unix", filepath.Join(dir, "herdr-app", "herdr-app.sock"))
	if err != nil {
		return
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	if _, err := conn.Write(append(raw(map[string]any{"do": command, "args": args}), '\n')); err == nil {
		_, _ = bufio.NewReader(conn).ReadString('\n')
	}
}

// space finds the space of Herdr that belongs to a folder: one that was made for it, or one
// with a terminal in it. When there is none, the id that is given back is new, and Herdr makes
// a space for it.
func space(ctx context.Context, w Workspace) (id string, made bool) {
	same := func(a, b string) bool { return a != "" && realPath(a) == realPath(b) }
	var doc struct {
		Value struct {
			Spaces []struct {
				ID      string `json:"id"`
				Folder  string `json:"folder"`
				Machine string `json:"machine"`
			} `json:"spaces"`
		} `json:"value"`
	}
	own := "orbit-" + w.ID
	if hc(ctx, "doc.get", map[string]any{"name": "herdr-app"}, &doc) == nil {
		for _, s := range doc.Value.Spaces {
			if s.ID == own || (s.Machine == "" && same(s.Folder, w.Path)) {
				return s.ID, false
			}
		}
	}
	var list struct {
		Terminals []hcTerminal `json:"terminals"`
	}
	if hc(ctx, "terminal.list", struct{}{}, &list) == nil {
		for _, t := range list.Terminals {
			if s := t.Labels["herdr.space"]; s != "" && !strings.Contains(t.Address, "/") && (s == own || same(t.Cwd, w.Path)) {
				return s, false
			}
		}
	}
	return own, true
}

func realPath(p string) string {
	if r, err := filepath.EvalSymlinks(p); err == nil {
		return r
	}
	return filepath.Clean(p)
}
