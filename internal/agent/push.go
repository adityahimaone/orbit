package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Source returns nodes and the time they were collected.
type Source func(context.Context) (any, time.Time, error)

// Config holds where to push. All secrets come from the environment.
type Config struct {
	URL, Token                   string
	AccessClientID, AccessSecret string
}

// Validate refuses to send secrets over plain HTTP, except to this machine.
func (c Config) Validate() error {
	u, err := url.Parse(c.URL)
	if err != nil || u.Hostname() == "" {
		return errors.New("ORBIT_URL is not a URL")
	}
	ip := net.ParseIP(u.Hostname())
	local := u.Hostname() == "localhost" || (ip != nil && ip.IsLoopback())
	if u.Scheme != "https" && !(u.Scheme == "http" && local) {
		return errors.New("ORBIT_URL must be https")
	}
	if len(c.Token) < 20 {
		return errors.New("set ORBIT_AGENT_TOKEN")
	}
	if !local && (c.AccessClientID == "" || c.AccessSecret == "") {
		return errors.New("set CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET")
	}
	return nil
}

type part struct {
	CollectedAt string `json:"collected_at,omitempty"`
	Nodes       any    `json:"nodes,omitempty"`
	Error       string `json:"error,omitempty"`
}

// Snapshot asks every source. A failing source is reported, never filled with old data.
func Snapshot(ctx context.Context, sources map[string]Source) map[string]part {
	out := map[string]part{}
	for name, read := range sources {
		sctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		nodes, at, err := read(sctx)
		cancel()
		if err != nil {
			out[name] = part{Error: err.Error()}
			continue
		}
		out[name] = part{CollectedAt: at.UTC().Format(time.RFC3339Nano), Nodes: nodes}
	}
	return out
}

// Never follow redirects: an Access login redirect must not receive the secrets.
var client = &http.Client{Timeout: 20 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

// Push sends one snapshot; kind is "devices" or "services". It returns when Orbit's own
// checks last ran, or the zero time when Orbit does not say.
func Push(ctx context.Context, c Config, kind string, snapshot any) (time.Time, error) {
	at, _, err := PushWatched(ctx, c, kind, snapshot)
	return at, err
}

// PushWatched is Push, and also says whether somebody is looking at the connection charts.
func PushWatched(ctx context.Context, c Config, kind string, snapshot any) (time.Time, bool, error) {
	var none time.Time
	b, err := json.Marshal(snapshot)
	if err != nil {
		return none, false, err
	}
	res, err := c.do(ctx, http.MethodPost, kind, bytes.NewReader(b))
	if err != nil {
		return none, false, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return none, false, fmt.Errorf("push %s: status %d", kind, res.StatusCode)
	}
	var reply struct {
		CronAt int64 `json:"cron_at"`
		Watch  bool  `json:"watch"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 4096)).Decode(&reply); err != nil {
		return none, false, fmt.Errorf("push %s: unexpected answer", kind)
	}
	if reply.CronAt == 0 {
		return none, reply.Watch, nil
	}
	return time.Unix(reply.CronAt, 0), reply.Watch, nil
}

// Get reads one kind of data that this token may read.
func Get(ctx context.Context, c Config, kind string, into any) error {
	res, err := c.do(ctx, http.MethodGet, kind, nil)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("get %s: status %d", kind, res.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 32<<20)).Decode(into); err != nil {
		return fmt.Errorf("get %s: unexpected answer", kind)
	}
	return nil
}

// ErrDenied says that the token may not do this.
var ErrDenied = errors.New("Orbit refused the token: it needs the scope for this, see docs/DEPLOY.md")

// Post sends one document and reads the answer. An error gives the reason that Orbit names.
func Post(ctx context.Context, c Config, kind string, v, into any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	res, err := c.do(ctx, http.MethodPost, kind, bytes.NewReader(b))
	if err != nil {
		return err
	}
	defer res.Body.Close()
	answer, err := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	if err != nil {
		return err
	}
	if res.StatusCode != http.StatusOK {
		var why struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(answer, &why)
		if res.StatusCode == http.StatusUnauthorized || why.Error == "missing_scope" {
			return ErrDenied
		}
		return fmt.Errorf("status %d %s", res.StatusCode, why.Error)
	}
	return json.Unmarshal(answer, into)
}

func (c Config) do(ctx context.Context, method, kind string, body io.Reader) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimSuffix(c.URL, "/")+"/api/agent/"+kind, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.Token)
	if c.AccessClientID != "" {
		req.Header.Set("CF-Access-Client-Id", c.AccessClientID)
		req.Header.Set("CF-Access-Client-Secret", c.AccessSecret)
	}
	return client.Do(req)
}

// Mark records in dir that Orbit took the data and is still running its checks. orbit-watch
// reads the file's age. A Worker that answers but no longer checks anything leaves no mark.
func Mark(dir string, cronAt, now time.Time) error {
	if dir == "" {
		return nil
	}
	if !cronAt.IsZero() && now.Sub(cronAt) > 10*time.Minute {
		return fmt.Errorf("orbit answers, but its checks last ran at %s", cronAt.UTC().Format(time.RFC3339))
	}
	return os.WriteFile(filepath.Join(dir, "accepted"), []byte(now.UTC().Format(time.RFC3339)+"\n"), 0o644)
}
