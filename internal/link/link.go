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
	"strings"
	"time"

	"github.com/coder/websocket"
)

// Version is sent to Orbit.
const Version = "1"

const (
	pingEvery = 25 * time.Second
	pingLimit = 15 * time.Second
	replaced  = websocket.StatusCode(4000)
	maxWait   = time.Minute
)

// Client keeps one connection to Orbit open.
type Client struct {
	URL                          string // the address of Orbit, without a path
	AccessClientID, AccessSecret string
	Key                          ed25519.PrivateKey
	Pool                         *Pool
}

type call struct {
	Type   string          `json:"type"`
	ID     string          `json:"id"`
	Server string          `json:"server"`
	Hash   string          `json:"hash"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
	MS     int             `json:"ms"`
}

type offer struct {
	Name string `json:"name"`
	Kind string `json:"kind"`
	Hash string `json:"hash"`
}

// Run connects, and connects again whenever the connection ends, until ctx is done.
func (c *Client) Run(ctx context.Context) {
	defer c.Pool.Close()
	wait := time.Second
	for ctx.Err() == nil {
		start := time.Now()
		err := c.once(ctx)
		if ctx.Err() != nil {
			return
		}
		if time.Since(start) > maxWait {
			wait = time.Second
		}
		// Another program with the same key took over. Fighting for it would drop calls.
		if websocket.CloseStatus(err) == replaced {
			wait = maxWait
			err = errors.New("another orbit-link uses the key of this computer")
		}
		slog.Warn("not connected to Orbit", "error", err, "retry", wait)
		select {
		case <-ctx.Done():
		case <-time.After(wait + rand.N(wait/2)):
		}
		wait = min(wait*2, maxWait)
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
	if err := conn.Write(ctx, websocket.MessageText, raw(map[string]any{"type": "hello", "version": Version, "servers": offers})); err != nil {
		return err
	}
	slog.Info("connected to Orbit", "servers", len(offers))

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
		if json.Unmarshal(b, &m) != nil || m.Type != "call" || m.ID == "" {
			continue
		}
		go c.answer(ctx, conn, m)
	}
}

// keepAlive sends "ping", which Cloudflare answers itself. A missing answer means the network
// changed or the computer slept. It returns false when the connection is dead.
func (c *Client) keepAlive(ctx context.Context, conn *websocket.Conn, heard <-chan struct{}) bool {
	for {
		select {
		case <-ctx.Done():
			return true
		case <-time.After(pingEvery):
		}
		c.Pool.Tidy(time.Now())
		if conn.Write(ctx, websocket.MessageText, []byte("ping")) != nil {
			return false
		}
		select {
		case <-ctx.Done():
			return true
		case <-heard:
		case <-time.After(pingLimit):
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
