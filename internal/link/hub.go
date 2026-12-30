package link

// Apps on this computer use the MCP hub through orbit-link (ezlink, see docs/ezlink.md). The app
// keeps nothing: each request is signed with the key of this computer, and Orbit decides what
// the app of that name may do here.

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	hubMax     = 256 * 1024
	hubTimeout = 60 * time.Second
	// The protocol of the requests this program writes itself.
	hubProtocol = "2025-11-25"
)

var appName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)

// ValidApp says whether an app can have this name.
func ValidApp(name string) bool { return appName.MatchString(name) }

// Hub is how this computer reaches Orbit's MCP hub for its apps.
type Hub struct {
	Origin                       string
	AccessClientID, AccessSecret string
	Key                          ed25519.PrivateKey
}

// Access answers with a redirect to its sign-in page, which must not receive the request.
var hubHTTP = &http.Client{Timeout: hubTimeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

// Post sends one JSON-RPC message of an app and returns Orbit's answer as it is.
func (h Hub) Post(ctx context.Context, app string, message []byte, now time.Time) (status int, body []byte, err error) {
	if !ValidApp(app) || len(message) > hubMax {
		return 0, nil, errors.New("bad app name or too large a request")
	}
	origin := strings.TrimSuffix(h.Origin, "/")
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, origin+"/api/agent/hub", bytes.NewReader(message))
	if err != nil {
		return 0, nil, errors.New("ORBIT_URL is not an address")
	}
	nonce := make([]byte, 16)
	if _, err := rand.Read(nonce); err != nil {
		return 0, nil, err
	}
	at, once, sum := strconv.FormatInt(now.UnixMilli(), 10), b64.EncodeToString(nonce), sha256.Sum256(message)
	text := strings.Join([]string{"orbit-hub-1", origin, at, once, app, hex.EncodeToString(sum[:])}, "\n")
	for k, v := range map[string]string{
		"Content-Type": "application/json", "Accept": "application/json, text/event-stream", "MCP-Protocol-Version": hubProtocol,
		"Orbit-Key": Public(h.Key), "Orbit-Time": at, "Orbit-Nonce": once, "Orbit-App": app, "Orbit-Signature": b64.EncodeToString(ed25519.Sign(h.Key, []byte(text))),
		"CF-Access-Client-Id": h.AccessClientID, "CF-Access-Client-Secret": h.AccessSecret,
	} {
		if v != "" {
			req.Header.Set(k, v)
		}
	}
	res, err := hubHTTP.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	body, err = io.ReadAll(io.LimitReader(res.Body, 8<<20))
	return res.StatusCode, body, err
}

// ErrNoDesk says that no orbit-link of this user is running.
var ErrNoDesk = errors.New("orbit-link is not running. Start it with: orbit-link start")

// AskDesk sends a request of an app through the orbit-link that runs for this user. It holds the
// secrets, so this works where they can not be read, such as over SSH.
func AskDesk(socket, app string, message []byte) (status int, body []byte, err error) {
	c, err := net.DialTimeout("unix", socket, 2*time.Second)
	if err != nil {
		return 0, nil, ErrNoDesk
	}
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(hubTimeout + 10*time.Second))
	if _, err := c.Write(append(raw(map[string]any{"op": "hub", "args": map[string]any{"app": app, "message": json.RawMessage(message)}}), '\n')); err != nil {
		return 0, nil, ErrNoDesk
	}
	var reply struct {
		OK     bool
		Code   string
		Result struct {
			Status int
			Body   string
		}
	}
	if err := json.NewDecoder(io.LimitReader(c, 16<<20)).Decode(&reply); err != nil {
		return 0, nil, errors.New("orbit-link gave no answer")
	}
	switch {
	case reply.OK:
		return reply.Result.Status, []byte(reply.Result.Body), nil
	case reply.Code == "offline":
		return 0, nil, errors.New("orbit-link is paused or still starting")
	case reply.Code == "bad_request":
		return 0, nil, errors.New("this orbit-link is older than the command. Start it again: orbit-link install")
	default:
		return 0, nil, fmt.Errorf("orbit-link could not reach Orbit (%s)", reply.Code)
	}
}

// prove makes the one call that shows that an app is connected, the way the app will. It returns
// the text of the tool, or the code of what failed.
func (h Hub) prove(ctx context.Context, app, tool string) (string, *Error) {
	message := raw(map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": map[string]any{"name": "call", "arguments": map[string]any{"tool": tool, "arguments": map[string]any{}}}})
	status, body, err := h.Post(ctx, app, message, time.Now())
	var reply struct {
		Error  *struct{ Message string }
		Result *struct {
			IsError bool `json:"isError"`
			Content []struct{ Text string }
		}
	}
	switch {
	case err != nil:
		return "", &Error{Code: "no_answer"}
	case json.Unmarshal(body, &reply) != nil || (reply.Error == nil && reply.Result == nil):
		// Not an answer of the hub: Cloudflare Access stands in front of it.
		return "", &Error{Code: "access_refused", Message: "status " + strconv.Itoa(status)}
	case reply.Error != nil:
		return "", &Error{Code: "refused", Message: reply.Error.Message}
	}
	text := ""
	if len(reply.Result.Content) > 0 {
		text = reply.Result.Content[0].Text
	}
	switch {
	case reply.Result.IsError:
		return "", &Error{Code: "tool_failed"}
	case strings.HasPrefix(text, `{"status":"needs_approval"`):
		return "", &Error{Code: "tool_blocked"}
	case len(text) > 64*1024:
		text = ""
	}
	return text, nil
}
