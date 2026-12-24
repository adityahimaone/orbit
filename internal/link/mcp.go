package link

import (
	"context"
	"encoding/json"
	"errors"
	"time"
)

// Error is an answer Orbit understands. Message is only set for text that the server itself
// sent to whoever called it.
type Error struct{ Code, Message string }

func (e *Error) Error() string { return e.Code + " " + e.Message }

var (
	errFailed = &Error{Code: "server_failed"}
	errAuth   = &Error{Code: "unauthorized"}
	errLarge  = &Error{Code: "too_large"}
	errSlow   = &Error{Code: "no_answer"}
)

const (
	protocol   = "2025-11-25"
	maxMessage = 1024 * 1024
	startLimit = 20 * time.Second
)

type message struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"error,omitempty"`
}

// result turns a server's answer into a result or an Error.
func (m *message) result() (json.RawMessage, error) {
	if m.Error != nil {
		return nil, &Error{"refused", m.Error.Message}
	}
	if len(m.Result) == 0 || m.Result[0] != '{' {
		return nil, errFailed
	}
	return m.Result, nil
}

func raw(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}

func initParams() json.RawMessage {
	return raw(map[string]any{"protocolVersion": protocol, "capabilities": struct{}{}, "clientInfo": map[string]string{"name": "orbit-link", "version": Version}})
}

// session is a server that is ready to answer.
type session interface {
	request(ctx context.Context, method string, params json.RawMessage) (json.RawMessage, error)
	close()
}

// slow replaces a passed deadline by the code for it.
func slow(ctx context.Context, err error) error {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return errSlow
	}
	var e *Error
	if errors.As(err, &e) {
		return e
	}
	return errFailed
}
