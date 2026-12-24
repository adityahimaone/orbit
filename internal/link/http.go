package link

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// web is a server that answers MCP over HTTP, at an address or behind a Unix socket.
type web struct {
	url, bearer, version, id string
	client                   *http.Client
	next                     atomic.Int64
}

func startWeb(ctx context.Context, s Server) (session, error) {
	w := &web{url: s.URL, client: &http.Client{
		// The token must not follow a redirect to another place.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
	transport := &http.Transport{MaxIdleConns: 4, IdleConnTimeout: time.Minute}
	if s.Socket != "" {
		w.url = "http://localhost" + s.Path
		if s.Path == "" {
			w.url += "/mcp"
		}
		transport.DialContext = func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", s.Socket)
		}
	}
	w.client.Transport = transport
	if s.Bearer != "" {
		if w.bearer = os.Getenv(s.Bearer); w.bearer == "" {
			return nil, errAuth
		}
	}
	ctx, cancel := context.WithTimeout(ctx, startLimit)
	defer cancel()
	b, err := w.request(ctx, "initialize", initParams())
	if err != nil {
		return nil, err
	}
	var hello struct {
		ProtocolVersion string `json:"protocolVersion"`
	}
	if json.Unmarshal(b, &hello) != nil || hello.ProtocolVersion == "" {
		return nil, errFailed
	}
	w.version = hello.ProtocolVersion
	res, err := w.post(ctx, message{Method: "notifications/initialized"})
	if err != nil {
		return nil, slow(ctx, err)
	}
	res.Body.Close()
	return w, nil
}

func (w *web) headers(r *http.Request) {
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Accept", "application/json, text/event-stream")
	if w.bearer != "" {
		r.Header.Set("Authorization", "Bearer "+w.bearer)
	}
	if w.version != "" {
		r.Header.Set("MCP-Protocol-Version", w.version)
	}
	if w.id != "" {
		r.Header.Set("Mcp-Session-Id", w.id)
	}
}

func (w *web) post(ctx context.Context, m message) (*http.Response, error) {
	m.JSONRPC = "2.0"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, w.url, bytes.NewReader(raw(m)))
	if err != nil {
		return nil, err
	}
	w.headers(req)
	res, err := w.client.Do(req)
	if err != nil {
		return nil, err
	}
	switch {
	case res.StatusCode == http.StatusUnauthorized || res.StatusCode == http.StatusForbidden:
		err = errAuth
	case res.StatusCode == http.StatusNotFound && w.id != "":
		err = errSession
	case res.StatusCode >= 300 && res.StatusCode < 400, res.StatusCode >= 500, res.StatusCode == http.StatusTooManyRequests:
		err = errFailed
	}
	if err != nil {
		res.Body.Close()
		return nil, err
	}
	return res, nil
}

// errSession means the server forgot this session and did not run the request.
var errSession = &Error{Code: "session"}

func (w *web) request(ctx context.Context, method string, params json.RawMessage) (json.RawMessage, error) {
	id := strconv.FormatInt(w.next.Add(1), 10)
	res, err := w.post(ctx, message{ID: json.RawMessage(id), Method: method, Params: params})
	if err != nil {
		return nil, slow(ctx, err)
	}
	defer res.Body.Close()
	if method == "initialize" {
		w.id = res.Header.Get("Mcp-Session-Id")
	}
	m, err := answer(res, id)
	if err != nil {
		return nil, slow(ctx, err)
	}
	return m.result()
}

// answer reads the reply with this id from a JSON body or an event stream.
func answer(res *http.Response, id string) (*message, error) {
	body := &io.LimitedReader{R: res.Body, N: maxMessage + 1}
	short := func(err error) error {
		if body.N <= 0 {
			return errLarge
		}
		if err == nil {
			err = errFailed
		}
		return err
	}
	if !strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") {
		var m message
		if err := json.NewDecoder(body).Decode(&m); err != nil {
			return nil, short(err)
		}
		return &m, nil
	}
	lines := bufio.NewReader(body)
	var data strings.Builder
	for {
		line, err := lines.ReadString('\n')
		line = strings.TrimRight(line, "\r\n")
		if v, ok := strings.CutPrefix(line, "data:"); ok {
			data.WriteString(strings.TrimPrefix(v, " ") + "\n")
		} else if line == "" && data.Len() > 0 {
			var m message
			if json.Unmarshal([]byte(data.String()), &m) == nil && m.Method == "" && string(m.ID) == id {
				return &m, nil
			}
			data.Reset()
		}
		if err != nil {
			return nil, short(err)
		}
	}
}

func (w *web) close() {
	if w.id != "" {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if req, err := http.NewRequestWithContext(ctx, http.MethodDelete, w.url, nil); err == nil {
			w.headers(req)
			if res, err := w.client.Do(req); err == nil {
				res.Body.Close()
			}
		}
	}
	w.client.CloseIdleConnections()
}
