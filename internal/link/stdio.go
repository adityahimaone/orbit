package link

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"strconv"
	"sync"
	"time"
)

// child is a running command that speaks MCP on its standard input and output.
type child struct {
	cmd     *exec.Cmd
	in      io.WriteCloser
	done    chan struct{} // closed when the output ends
	writing sync.Mutex    // one line at a time; separate, so a full pipe can not stop reading
	mu      sync.Mutex
	next    int
	waits   map[string]chan *message
	broken  error
}

// environment is built from nothing: the few variables every program needs, the settings from
// the file and the named secrets. The rest of this program's variables stay here.
func (s Server) environment() []string {
	var out []string
	add := func(k string) {
		if v, ok := os.LookupEnv(k); ok {
			out = append(out, k+"="+v)
		}
	}
	for _, k := range []string{"PATH", "HOME", "LANG", "TZ", "TMPDIR", "SYSTEMROOT", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "PATHEXT", "COMSPEC", "PROGRAMFILES", "PROGRAMDATA"} {
		add(k)
	}
	for k, v := range s.Env {
		out = append(out, k+"="+v)
	}
	for _, k := range s.Secrets {
		add(k)
	}
	return out
}

func startChild(ctx context.Context, s Server, stderr io.Writer) (session, error) {
	cmd := exec.Command(s.Command[0], s.Command[1:]...)
	cmd.Env = s.environment()
	cmd.Stderr = stderr
	cmd.WaitDelay = 2 * time.Second
	group(cmd)
	in, err := cmd.StdinPipe()
	if err != nil {
		return nil, errFailed
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, errFailed
	}
	if err := cmd.Start(); err != nil {
		return nil, errFailed
	}
	c := &child{cmd: cmd, in: in, done: make(chan struct{}), waits: map[string]chan *message{}}
	go c.read(out)
	ctx, cancel := context.WithTimeout(ctx, startLimit)
	defer cancel()
	if _, err := c.request(ctx, "initialize", initParams()); err != nil {
		c.close()
		return nil, err
	}
	if err := c.send(message{Method: "notifications/initialized"}); err != nil {
		c.close()
		return nil, errFailed
	}
	return c, nil
}

func (c *child) read(out io.Reader) {
	err := error(errFailed)
	lines := bufio.NewScanner(out)
	lines.Buffer(make([]byte, 0, 64*1024), maxMessage)
	for lines.Scan() {
		var m message
		if json.Unmarshal(lines.Bytes(), &m) != nil {
			continue // some servers print a banner
		}
		if m.Method != "" {
			c.serve(m)
			continue
		}
		c.mu.Lock()
		if w := c.waits[string(m.ID)]; w != nil {
			w <- &m
			delete(c.waits, string(m.ID))
		}
		c.mu.Unlock()
	}
	if lines.Err() == bufio.ErrTooLong {
		err = errLarge
	}
	c.mu.Lock()
	c.broken = err
	c.mu.Unlock()
	close(c.done)
	stop(c.cmd)
	_ = c.cmd.Wait()
}

// serve answers what a server asks of its client. Orbit offers nothing, so it can only be alive.
func (c *child) serve(m message) {
	if len(m.ID) == 0 {
		return
	}
	reply := map[string]any{"jsonrpc": "2.0", "id": m.ID, "error": map[string]any{"code": -32601, "message": "not supported"}}
	if m.Method == "ping" {
		reply = map[string]any{"jsonrpc": "2.0", "id": m.ID, "result": struct{}{}}
	}
	// In the background: a server that does not read must not stop us from reading.
	go func() { _ = c.write(raw(reply)) }()
}

func (c *child) send(m message) error {
	m.JSONRPC = "2.0"
	return c.write(raw(m))
}

func (c *child) write(b []byte) error {
	c.writing.Lock()
	defer c.writing.Unlock()
	_, err := c.in.Write(append(b, '\n'))
	return err
}

func (c *child) request(ctx context.Context, method string, params json.RawMessage) (json.RawMessage, error) {
	c.mu.Lock()
	if c.broken != nil {
		defer c.mu.Unlock()
		return nil, c.broken
	}
	c.next++
	id := strconv.Itoa(c.next)
	w := make(chan *message, 1)
	c.waits[id] = w
	c.mu.Unlock()
	sent := make(chan error, 1)
	go func() { sent <- c.send(message{ID: json.RawMessage(id), Method: method, Params: params}) }()
	for {
		select {
		case m := <-w:
			return m.result()
		case err := <-sent:
			if err != nil {
				return nil, errFailed
			}
			sent = nil
		case <-c.done:
			// The answer may have arrived just before the end.
			select {
			case m := <-w:
				return m.result()
			default:
				return nil, c.broken
			}
		case <-ctx.Done():
			c.mu.Lock()
			delete(c.waits, id)
			c.mu.Unlock()
			if method != "initialize" {
				go func() {
					_ = c.send(message{Method: "notifications/cancelled", Params: raw(map[string]any{"requestId": json.RawMessage(id)})})
				}()
			}
			return nil, slow(ctx, ctx.Err())
		}
	}
}

// close asks the program to end by closing its input, then makes sure of it.
func (c *child) close() {
	_ = c.in.Close()
	select {
	case <-c.done:
	case <-time.After(2 * time.Second):
		stop(c.cmd)
	}
}
