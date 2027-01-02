package link

import (
	"context"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"runtime/debug"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
)

// Version is sent to Orbit.
const Version = "8"

// built is set by the build of the desktop app, which is made more often than this program changes.
var built string

// Built is when the code of this program was committed, in seconds, or 0 when that is not known.
// The desktop app compares it, to offer the newer one of two.
func Built() int64 {
	if n, err := strconv.ParseInt(built, 10, 64); err == nil {
		return n
	}
	b, _ := debug.ReadBuildInfo()
	if b == nil {
		return 0
	}
	for _, s := range b.Settings {
		if s.Key == "vcs.time" {
			if t, err := time.Parse(time.RFC3339, s.Value); err == nil {
				return t.Unix()
			}
		}
	}
	return 0
}

const (
	pingEvery = 25 * time.Second
	pingLimit = 15 * time.Second
	wakeLimit = 5 * time.Second // for the answer to the first ping after a sleep
	replaced  = websocket.StatusCode(4000)
	maxWait   = time.Minute
)

// Client keeps one connection to Orbit open.
type Client struct {
	URL                          string // the address of Orbit, without a path
	AccessClientID, AccessSecret string
	Key                          ed25519.PrivateKey
	Pool                         *Pool
	Runs                         *Runner // nil: this computer runs nothing for Orbit
	Power                        *Plugs  // nil: this computer turns nothing on or off
	Shells                       *Shells // nil: no terminals
	// Clipboard is nil while this computer does not share it.
	Clipboard *ClipboardConfig
	Metrics   *Metrics // nil: says nothing about itself
	Scan      *Scanner // nil: checks nothing for the Security Center
	Edit      *Editor  // nil: link.json is changed on this computer only
	Desk      *Desk    // nil: no desktop app asks here
}

// run is the run a message asks for. "into" is also a word of the review, whose field hides
// the one of the Spec.
func (m call) run() Spec {
	s := m.Spec
	s.Into = m.Into
	return s
}

type call struct {
	Type   string          `json:"type"`
	ID     string          `json:"id"`
	Server string          `json:"server"`
	Hash   string          `json:"hash"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
	MS     int             `json:"ms"`
	// For runs.
	Spec
	Seq int  `json:"seq"`
	On  bool `json:"on"`
	// For the review of a card.
	Action  string   `json:"action"`
	Title   string   `json:"title"`
	Message string   `json:"message"`
	Paths   []string `json:"paths"`
	Hunks   []Pick   `json:"hunks"`
	Push    bool     `json:"push"`
	Into    string   `json:"into"`
	// For the answer to a question of a run.
	Ask      string `json:"ask"`
	Decision string `json:"decision"`
	// For the branches of a folder, and for its AGENTS.md.
	// For a search of the clipboard.
	Query string `json:"query"`
	// For a change of one clip.
	Do      string  `json:"do"`
	Clip    string  `json:"clip"`
	Pinned  bool    `json:"pinned"`
	Fetch   bool    `json:"fetch"`
	Content *string `json:"content"`
	Rev     string  `json:"rev"`
	// For power.
	Target string `json:"target"`
	// For terminals.
	Data string `json:"data"`
	Cols int    `json:"cols"`
	Rows int    `json:"rows"`
	// For the proof that an app of this computer is connected.
	App  string `json:"app"`
	Tool string `json:"tool"`
	// For link.json.
	Edit
}

type offer struct {
	Name string `json:"name"`
	Kind string `json:"kind"`
	Hash string `json:"hash"`
}

// Run connects, and connects again whenever the connection ends, until ctx is done.
func (c *Client) Run(ctx context.Context) {
	defer c.Pool.Close()
	if c.Runs != nil {
		c.Runs.Continue()
	}
	wait := time.Second
	for ctx.Err() == nil {
		start := time.Now()
		err := c.once(ctx)
		if ctx.Err() != nil {
			return
		}
		if time.Since(start) > maxWait || slept(start) {
			wait = time.Second
		}
		// Another program with the same key took over. Fighting for it would drop calls.
		if websocket.CloseStatus(err) == replaced {
			wait = maxWait
			err = errors.New("another orbit-link uses the key of this computer")
		}
		slog.Warn("not connected to Orbit", "error", err, "retry", wait)
		c.Desk.lost(err)
		if pause(ctx, wait+rand.N(wait/2)) {
			wait = time.Second // the network is coming back, so the waits start small again
		} else {
			wait = min(wait*2, maxWait)
		}
	}
}

func (c *Client) once(ctx context.Context) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	header := http.Header{}
	origin := strings.TrimSuffix(c.URL, "/")
	Sign(header, c.Key, origin, time.Now())
	if c.AccessClientID != "" {
		header.Set("CF-Access-Client-Id", c.AccessClientID)
		header.Set("CF-Access-Client-Secret", c.AccessSecret)
	}
	dial, stop := context.WithTimeout(ctx, 20*time.Second)
	conn, res, err := websocket.Dial(dial, origin+"/api/agent/link", &websocket.DialOptions{HTTPHeader: header, HTTPClient: &http.Client{
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}})
	stop()
	if err != nil {
		if res != nil {
			return fmt.Errorf("status %d", res.StatusCode)
		}
		return err
	}
	defer conn.CloseNow()
	conn.SetReadLimit(2 * maxMessage)

	offers := []offer{}
	for _, s := range c.Pool.servers {
		offers = append(offers, offer{s.Name, s.Kind(), s.Hash()})
	}
	hello := map[string]any{"type": "hello", "version": Version, "servers": offers, "specs": Specs()}
	if c.Power != nil {
		hello["power"] = c.Power.Offer()
	}
	if c.Shells != nil {
		hello["terminals"] = c.Shells.Offer()
	}
	if c.Edit != nil {
		if state := c.Edit.State(); state != "" {
			hello["manage"] = state
		}
	}
	if c.Scan != nil {
		hello["scan"] = c.Scan.Offer()
	}
	// Terminals end with the connection they were opened on.
	connected, gone := context.WithCancel(ctx)
	defer gone()
	if c.Runs != nil {
		hello["runs"] = c.Runs.Offer()
		hello["active"] = c.Runs.Known()
		hello["catalog"] = true // a message of its own follows
	}
	if err := conn.Write(ctx, websocket.MessageText, raw(hello)); err != nil {
		return err
	}
	if c.Runs != nil {
		go c.Runs.deliver(ctx, func(b []byte) error { return conn.Write(ctx, websocket.MessageText, b) })
		// Asking each harness about itself takes a while, so it follows the hello.
		go c.catalogue(connected, conn)
		go c.Runs.Herdr(connected, func(b []byte) error { return conn.Write(connected, websocket.MessageText, b) })
	}
	slog.Info("connected to Orbit", "servers", len(offers))
	defer c.Desk.connected(func(b []byte) error { return conn.Write(connected, websocket.MessageText, b) })()
	if c.Metrics != nil {
		go c.report(connected, conn)
	}
	if c.Scan != nil {
		go c.Scan.Run(connected, func(v any) error { return conn.Write(connected, websocket.MessageText, raw(v)) })
	}

	heard := make(chan struct{}, 1)
	go func() {
		if !c.keepAlive(ctx, conn, heard) {
			conn.CloseNow() // ends the read below
		}
	}()
	for {
		_, b, err := conn.Read(ctx)
		if err != nil {
			return err
		}
		if string(b) == "pong" {
			select {
			case heard <- struct{}{}:
			default:
			}
			continue
		}
		var m call
		if json.Unmarshal(b, &m) != nil || m.ID == "" {
			continue
		}
		if m.Type == "desk" {
			c.Desk.answered(m.ID, b)
			continue
		}
		switch {
		case m.Type == "probe":
			go func() {
				work, cancel := context.WithTimeout(ctx, 25*time.Second)
				defer cancel()
				text, failed := c.hub().prove(work, m.App, m.Tool)
				reply := map[string]any{"type": "result", "id": m.ID, "result": map[string]any{"text": text}}
				if failed != nil {
					reply = map[string]any{"type": "error", "id": m.ID, "code": failed.Code, "message": failed.Message}
				}
				_ = conn.Write(ctx, websocket.MessageText, raw(reply))
			}()
		case m.Type == "scan" && c.Scan != nil:
			c.Scan.Ask()
		case m.Type == "clips":
			go func() {
				found, err := Clips(c.Clipboard, m.Query)
				reply := map[string]any{"type": "result", "id": m.ID, "result": map[string]any{"clips": found}}
				if err != nil {
					e := errFailed
					errors.As(err, &e)
					reply = map[string]any{"type": "error", "id": m.ID, "code": e.Code, "message": e.Message}
				}
				_ = conn.Write(ctx, websocket.MessageText, raw(reply))
			}()
		case m.Type == "clip":
			go func() {
				reply := map[string]any{"type": "result", "id": m.ID, "result": map[string]any{"ok": true}}
				if err := ClipAct(c.Clipboard, m.Do, m.Clip, m.Pinned); err != nil {
					e := errFailed
					errors.As(err, &e)
					reply = map[string]any{"type": "error", "id": m.ID, "code": e.Code, "message": e.Message}
				}
				_ = conn.Write(ctx, websocket.MessageText, raw(reply))
			}()
		case m.Type == "call":
			go c.answer(ctx, conn, m)
		case m.Type == "power" && c.Power != nil:
			go func() {
				work, cancel := context.WithTimeout(ctx, time.Minute)
				defer cancel()
				res, err := c.Power.Do(work, m.Target, m.Action)
				reply := map[string]any{"type": "result", "id": m.ID, "result": res}
				if err != nil {
					e := errFailed
					errors.As(err, &e)
					reply = map[string]any{"type": "error", "id": m.ID, "code": e.Code, "message": e.Message}
				}
				_ = conn.Write(ctx, websocket.MessageText, raw(reply))
			}()
		case m.Type == "config" && c.Edit != nil:
			go func() {
				res, err := c.Edit.Do(m.Action, m.Edit)
				reply := map[string]any{"type": "result", "id": m.ID, "result": res}
				if err != nil {
					e := errFailed
					errors.As(err, &e)
					reply = map[string]any{"type": "error", "id": m.ID, "code": e.Code, "message": e.Message}
				}
				_ = conn.Write(ctx, websocket.MessageText, raw(reply))
			}()
		case strings.HasPrefix(m.Type, "term-"):
			c.terminal(connected, conn, m)
		case c.Runs == nil:
		case m.Type == "files":
			go func() {
				work, cancel := context.WithTimeout(ctx, 20*time.Second)
				defer cancel()
				res, err := c.Runs.Files(work, m.Workspace)
				reply := map[string]any{"type": "result", "id": m.ID, "result": res}
				if err != nil {
					e := errFailed
					errors.As(err, &e)
					reply = map[string]any{"type": "error", "id": m.ID, "code": e.Code, "message": e.Message}
				}
				_ = conn.Write(ctx, websocket.MessageText, raw(reply))
			}()
		case m.Type == "branches" || m.Type == "agents":
			go func() {
				work, cancel := context.WithTimeout(ctx, 90*time.Second)
				defer cancel()
				var res map[string]any
				var err error
				if m.Type == "branches" {
					res, err = c.Runs.Branches(work, m.Workspace, m.Fetch)
				} else {
					res, err = c.Runs.Agents(work, m.Workspace, m.Content, m.Rev)
				}
				reply := map[string]any{"type": "result", "id": m.ID, "result": res}
				if err != nil {
					e := errFailed
					errors.As(err, &e)
					reply = map[string]any{"type": "error", "id": m.ID, "code": e.Code, "message": e.Message}
				}
				_ = conn.Write(ctx, websocket.MessageText, raw(reply))
			}()
		case m.Type == "review":
			go func() {
				work, cancel := context.WithTimeout(ctx, 3*time.Minute)
				defer cancel()
				res, err := c.Runs.Review(work, m.Workspace, m.Card, Verdict{Action: m.Action, Title: m.Title, Message: m.Message, Paths: m.Paths, Hunks: m.Hunks, Push: m.Push, Into: m.Into, Parent: m.Parent})
				reply := map[string]any{"type": "result", "id": m.ID, "result": res}
				if err != nil {
					e := errFailed
					errors.As(err, &e)
					reply = map[string]any{"type": "error", "id": m.ID, "code": e.Code, "message": e.Message}
				}
				_ = conn.Write(ctx, websocket.MessageText, raw(reply))
			}()
		case m.Type == "run":
			spec := m.run()
			spec.ID, spec.Title = m.ID, m.Title
			c.Runs.Start(spec)
		case m.Type == "allow":
			c.Runs.Answer(m.ID, m.Ask, m.Decision)
		case m.Type == "stop":
			c.Runs.Stop(m.ID)
		case m.Type == "ack":
			c.Runs.Ack(m.ID, m.Seq)
		case m.Type == "watch":
			c.Runs.Watch(m.On)
		}
	}
}

func (c *Client) hub() Hub {
	return Hub{Origin: c.URL, AccessClientID: c.AccessClientID, AccessSecret: c.AccessSecret, Key: c.Key}
}

// Idle says whether nothing would be cut off by starting again with another link.json.
func (c *Client) Idle() bool {
	return len(c.Pool.slots) == 0 && (c.Runs == nil || c.Runs.idle()) && (c.Power == nil || c.Power.idle())
}

// catalogue says which harnesses are here, now and every hour.
func (c *Client) catalogue(ctx context.Context, conn *websocket.Conn) {
	t := time.NewTicker(catalogEvery + time.Minute)
	defer t.Stop()
	for {
		list := c.Runs.Catalog(ctx)
		if ctx.Err() != nil || conn.Write(ctx, websocket.MessageText, raw(map[string]any{"type": "catalog", "harnesses": list})) != nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// report sends how this computer is doing, now and every minute.
func (c *Client) report(ctx context.Context, conn *websocket.Conn) {
	t := time.NewTicker(metricsEvery)
	defer t.Stop()
	for {
		readings := c.Metrics.Read(ctx)
		readings[0].Care = c.Desk.said() // the first is this computer
		if ctx.Err() != nil || conn.Write(ctx, websocket.MessageText, raw(map[string]any{"type": "metrics", "readings": readings})) != nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// terminal handles one message of a terminal. Keystrokes are handled in the order they came.
func (c *Client) terminal(ctx context.Context, conn *websocket.Conn, m call) {
	if c.Shells == nil {
		return
	}
	switch m.Type {
	case "term-open":
		c.Shells.Open(ctx, m.ID, m.Target, m.Cols, m.Rows, func(data string, closed bool) {
			kind := "term"
			if closed {
				kind = "term-closed"
			}
			_ = conn.Write(ctx, websocket.MessageText, raw(map[string]any{"type": kind, "id": m.ID, "data": data}))
		})
	case "term-in":
		c.Shells.Input(m.ID, m.Data)
	case "term-size":
		c.Shells.Resize(m.ID, m.Cols, m.Rows)
	case "term-close":
		c.Shells.Close(m.ID)
	}
}

// keepAlive sends "ping", which Cloudflare answers itself. A missing answer means the network
// changed or the computer slept, so it asks at once after a sleep. It returns false when the
// connection is dead.
func (c *Client) keepAlive(ctx context.Context, conn *websocket.Conn, heard <-chan struct{}) bool {
	for {
		limit := pingLimit
		if pause(ctx, pingEvery) {
			limit = wakeLimit
		}
		if ctx.Err() != nil {
			return true
		}
		c.Pool.Tidy(time.Now())
		if conn.Write(ctx, websocket.MessageText, []byte("ping")) != nil {
			return false
		}
		select {
		case <-ctx.Done():
			return true
		case <-heard:
		case <-time.After(limit):
			return false
		}
	}
}

func (c *Client) answer(ctx context.Context, conn *websocket.Conn, m call) {
	limit := min(max(time.Duration(m.MS)*time.Millisecond, time.Second), time.Minute)
	work, cancel := context.WithTimeout(ctx, limit)
	res, err := c.Pool.Do(work, m.Server, m.Hash, m.Method, m.Params)
	cancel()
	if err == nil && len(res) > maxMessage {
		err = errLarge
	}
	reply := map[string]any{"type": "result", "id": m.ID, "result": res}
	if err != nil {
		e := errFailed
		errors.As(err, &e)
		reply = map[string]any{"type": "error", "id": m.ID, "code": e.Code, "message": e.Message}
	}
	_ = conn.Write(ctx, websocket.MessageText, raw(reply))
}
