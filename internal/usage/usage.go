// Package usage counts what the coding assistants on this computer used. It reads what they
// already stored here and runs T3 Code's own usage command. No assistant's sign-in is read and
// no AI provider is asked, except DeepSeek's own balance route with the owner's API key.
//
// Only counts leave this package: day, assistant, model, tokens and cost. No prompt, reply, path,
// project name or session id is kept.
package usage

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/klauspost/compress/zstd"
)

// Days is how far back the report goes, in UTC days.
const Days = 90

// Row is one model of one assistant on one day. Cost is an estimate at API list prices.
// Unpriced counts the tokens that have no known price, which Cost leaves out.
type Row struct {
	Day            string  `json:"day"`
	Tool           string  `json:"tool"`
	Model          string  `json:"model"`
	Input          int64   `json:"input"`
	CacheRead      int64   `json:"cache_read"`
	CacheWrite     int64   `json:"cache_write"`
	Output         int64   `json:"output"`
	Cost           float64 `json:"cost"`
	Unpriced       int64   `json:"unpriced"`
	Savings        float64 `json:"savings"`
	CostInput      float64 `json:"cost_input"`
	CostCacheRead  float64 `json:"cost_cache_read"`
	CostCacheWrite float64 `json:"cost_cache_write"`
	CostOutput     float64 `json:"cost_output"`
}

// Tool says how many sessions one assistant had in the whole window.
type Tool struct {
	Tool     string `json:"tool"`
	Sessions int64  `json:"sessions"`
}

// Balance is what is left on a prepaid API account.
type Balance struct {
	Name     string  `json:"name"`
	Currency string  `json:"currency"`
	Total    float64 `json:"total"`
}

// Problem says why numbers of one source are missing, as a code that Orbit translates.
type Problem struct {
	Tool string `json:"tool"`
	Code string `json:"code"`
}

// Report is everything that is sent.
type Report struct {
	CollectedAt string    `json:"collected_at"`
	Rows        []Row     `json:"rows"`
	Tools       []Tool    `json:"tools"`
	Balances    []Balance `json:"balances"`
	Problems    []Problem `json:"problems"`
}

// Options says where to look.
type Options struct {
	Home        string
	DSHHome     string   // $DSH_HOME; ~/.dsh when empty
	T3          []string // the t3 command, such as ["/usr/local/bin/t3"]; empty when there is none
	Path        string   // PATH for that command; this program's own when empty
	DeepSeekKey string
	Now         time.Time
	Client      *http.Client
	BalanceURL  string // for tests
}

type key struct{ day, tool, model string }

type collector struct {
	since, until string
	rows         map[key]*Row
	sessions     map[string]int64
	problems     []Problem
}

func (c *collector) row(day, tool, model string) *Row {
	k := key{day, clip(tool), clip(model)}
	r := c.rows[k]
	if r == nil {
		r = &Row{Day: k.day, Tool: k.tool, Model: k.model}
		c.rows[k] = r
	}
	return r
}

func (c *collector) problem(tool, code string) {
	if p := (Problem{clip(tool), code}); !slices.Contains(c.problems, p) {
		c.problems = append(c.problems, p)
	}
}

func clip(s string) string {
	if r := []rune(s); len(r) > 80 {
		return string(r[:80])
	}
	return s
}

// MaxRows is what Orbit accepts. The oldest days are dropped first.
const MaxRows = 1500

// Collect asks every source. One that fails is named in Problems, never filled with old numbers.
func Collect(ctx context.Context, o Options) Report {
	now := o.Now.UTC()
	c := &collector{since: now.AddDate(0, 0, 1-Days).Format(time.DateOnly), until: now.Format(time.DateOnly), rows: map[key]*Row{}, sessions: map[string]int64{}}
	if len(o.T3) > 0 {
		c.t3(ctx, o.T3, o.Path)
	} else {
		c.problem("t3", "t3_missing")
	}
	c.commandCode(filepath.Join(o.Home, ".commandcode", "projects"))
	dsh := o.DSHHome
	if dsh == "" {
		dsh = filepath.Join(o.Home, ".dsh")
	}
	c.dsh(filepath.Join(dsh, "sessions"))
	out := Report{CollectedAt: now.Format(time.RFC3339), Rows: []Row{}, Tools: []Tool{}, Balances: []Balance{}}
	if o.DeepSeekKey != "" {
		b, err := balance(ctx, o)
		if err != nil {
			c.problem("deepseek", "balance_failed")
		}
		out.Balances = append(out.Balances, b...)
	}
	for _, r := range c.rows {
		out.Rows = append(out.Rows, *r)
	}
	// Newest first, so that the cap drops the oldest.
	slices.SortFunc(out.Rows, func(a, b Row) int {
		return strings.Compare(b.Day+"\x00"+b.Tool+"\x00"+b.Model, a.Day+"\x00"+a.Tool+"\x00"+a.Model)
	})
	if len(out.Rows) > MaxRows {
		out.Rows = out.Rows[:MaxRows]
		c.problem("all", "too_many")
	}
	for tool, n := range c.sessions {
		out.Tools = append(out.Tools, Tool{tool, n})
	}
	slices.SortFunc(out.Tools, func(a, b Tool) int { return strings.Compare(a.Tool, b.Tool) })
	out.Problems = append([]Problem{}, c.problems...)
	return out
}

// t3 reads `t3 usage cost`, which answers from the running T3 Code server. T3 only counts the
// assistants that the owner switched on there under "Show in Usage".
func (c *collector) t3(ctx context.Context, command []string, path string) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	args := append(slices.Clone(command[1:]), "usage", "cost", "--since", c.since, "--until", c.until)
	cmd := exec.CommandContext(ctx, command[0], args...)
	cmd.Env = environment(path)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	cmd.WaitDelay = 5 * time.Second
	out, err := cmd.Output()
	if err != nil {
		if strings.Contains(stderr.String(), "requires a running") {
			c.problem("t3", "t3_not_running")
		} else {
			c.problem("t3", "t3_failed")
		}
		return
	}
	var v struct {
		Buckets []struct {
			Day      string `json:"day"`
			Provider string `json:"provider"`
			Model    string `json:"model"`
			Totals   struct {
				Uncached int64 `json:"uncachedInputTokens"`
				Cached   int64 `json:"cachedInputTokens"`
				Creation int64 `json:"cacheCreationTokens"`
				Output   int64 `json:"outputTokens"`
			} `json:"totals"`
			Cost     float64 `json:"costUsd"`
			Savings  float64 `json:"cacheSavingsUsd"`
			Unpriced int64   `json:"unpricedTokens"`
			Category struct {
				Input      float64 `json:"input"`
				CacheRead  float64 `json:"cacheRead"`
				CacheWrite float64 `json:"cacheWrite"`
				Output     float64 `json:"output"`
			} `json:"categoryCostUsd"`
		} `json:"buckets"`
		Sources []struct {
			Fingerprint struct {
				Provider string `json:"provider"`
			} `json:"fingerprint"`
			Status   string `json:"status"`
			Sessions int64  `json:"distinctSessions"`
		} `json:"sources"`
		Access []struct {
			Provider string `json:"provider"`
		} `json:"accessRequests"`
	}
	if json.Unmarshal(out, &v) != nil || v.Buckets == nil {
		c.problem("t3", "t3_failed")
		return
	}
	for _, b := range v.Buckets {
		if b.Day < c.since || b.Day > c.until {
			continue
		}
		r := c.row(b.Day, b.Provider, b.Model)
		r.Input += b.Totals.Uncached
		r.CacheRead += b.Totals.Cached
		r.CacheWrite += b.Totals.Creation
		r.Output += b.Totals.Output
		r.Cost += b.Cost
		r.Savings += b.Savings
		r.Unpriced += b.Unpriced
		r.CostInput += b.Category.Input
		r.CostCacheRead += b.Category.CacheRead
		r.CostCacheWrite += b.Category.CacheWrite
		r.CostOutput += b.Category.Output
	}
	for _, s := range v.Sources {
		c.sessions[s.Fingerprint.Provider] += s.Sessions
		if s.Status == "failed" || s.Status == "partial" {
			c.problem(s.Fingerprint.Provider, "unreadable")
		}
	}
	for _, a := range v.Access {
		c.problem(a.Provider, "access_needed")
	}
}

// environment is what T3 gets: no other variable, so no secret that orbit-link holds reaches it.
func environment(path string) []string {
	if path == "" {
		path = os.Getenv("PATH")
	}
	env := []string{"PATH=" + path}
	for _, name := range []string{"HOME", "USER", "TMPDIR", "T3CODE_HOME", "SystemRoot", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "PATHEXT"} {
		if v, ok := os.LookupEnv(name); ok {
			env = append(env, name+"="+v)
		}
	}
	return env
}

// lines calls each with every line of r. A line can be many megabytes.
func lines(r io.Reader, each func([]byte)) error {
	b := bufio.NewReaderSize(io.LimitReader(r, 256<<20), 64<<10)
	for {
		line, err := b.ReadBytes('\n')
		if len(line) > 0 {
			each(line)
		}
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
	}
}

// recent says whether a file can hold records of the window.
func (c *collector) recent(e fs.DirEntry) bool {
	info, err := e.Info()
	return err == nil && info.Mode().IsRegular() && info.ModTime().UTC().Format(time.DateOnly) >= c.since
}

// commandCode reads ~/.commandcode/projects/<project>/<session>.jsonl. inputTokens there
// includes the cache reads and writes, and costUsd is Command Code's own estimate.
func (c *collector) commandCode(dir string) {
	files, err := filepath.Glob(filepath.Join(dir, "*", "*.jsonl"))
	if err != nil {
		return
	}
	seen := map[string]bool{}
	for _, name := range files {
		if strings.Contains(filepath.Base(name), ".prompts.") || strings.HasSuffix(name, ".checkpoints.jsonl") {
			continue
		}
		info, err := os.Lstat(name)
		if err != nil || !info.Mode().IsRegular() || info.ModTime().UTC().Format(time.DateOnly) < c.since {
			continue
		}
		f, err := os.Open(name)
		if err != nil {
			c.problem("commandcode", "unreadable")
			continue
		}
		counted := false
		err = lines(f, func(line []byte) {
			var v struct {
				Type  string    `json:"type"`
				ID    string    `json:"id"`
				At    time.Time `json:"timestamp"`
				Model string    `json:"model"`
				Usage *struct {
					Input      int64   `json:"inputTokens"`
					Output     int64   `json:"outputTokens"`
					CacheRead  int64   `json:"cacheReadTokens"`
					CacheWrite int64   `json:"cacheWriteTokens"`
					Cost       float64 `json:"costUsd"`
				} `json:"usage"`
			}
			if json.Unmarshal(line, &v) != nil || v.Type != "message" || v.Usage == nil {
				return
			}
			u, day := v.Usage, v.At.UTC().Format(time.DateOnly)
			// A fork copies records into a new file, so they are counted once.
			id := v.ID + "|" + v.At.String()
			if day < c.since || day > c.until || seen[id] || u.Input+u.Output <= 0 || min(u.Input, u.Output, u.CacheRead, u.CacheWrite) < 0 {
				return
			}
			seen[id], counted = true, true
			model := v.Model[strings.LastIndex(v.Model, "/")+1:]
			r := c.row(day, "commandcode", model)
			r.Input += max(0, u.Input-u.CacheRead-u.CacheWrite)
			r.CacheRead += u.CacheRead
			r.CacheWrite += u.CacheWrite
			r.Output += u.Output
			if u.Cost > 0 {
				r.Cost += u.Cost
			} else {
				r.Unpriced += u.Input + u.Output
			}
		})
		f.Close()
		if err != nil {
			c.problem("commandcode", "unreadable")
		}
		if counted {
			c.sessions["commandcode"]++
		}
	}
}

var dshLog = regexp.MustCompile(`^session(?:\.v(\d+))?\.jsonl(\.zstd)?$`)

// dsh reads DeepSeek Harness logs: sessions/<project>/<session>/session[.vN].jsonl[.zstd]. Its
// counts do not overlap, and it stores no cost.
func (c *collector) dsh(dir string) {
	sessions, err := filepath.Glob(filepath.Join(dir, "*", "*"))
	if err != nil {
		return
	}
	seen := map[string]bool{}
	for _, session := range sessions {
		entries, err := os.ReadDir(session)
		if err != nil {
			continue
		}
		// An upgraded session leaves the older format beside the newer one.
		best, version := fs.DirEntry(nil), -1
		for _, e := range entries {
			if m := dshLog.FindStringSubmatch(e.Name()); m != nil {
				if n, _ := strconv.Atoi(m[1]); n > version {
					best, version = e, n
				}
			}
		}
		if best == nil || !c.recent(best) {
			continue
		}
		counted, err := c.dshFile(filepath.Join(session, best.Name()), seen)
		if err != nil {
			c.problem("dsh", "unreadable")
		}
		if counted {
			c.sessions["dsh"]++
		}
	}
}

func (c *collector) dshFile(name string, seen map[string]bool) (counted bool, err error) {
	f, err := os.Open(name)
	if err != nil {
		return false, err
	}
	defer f.Close()
	var r io.Reader = f
	if strings.HasSuffix(name, ".zstd") {
		z, err := zstd.NewReader(f, zstd.WithDecoderConcurrency(1), zstd.WithDecoderMaxMemory(256<<20))
		if err != nil {
			return false, err
		}
		defer z.Close()
		r = z
	}
	model := ""
	err = lines(r, func(line []byte) {
		var v struct {
			Type string `json:"type"`
			Time int64  `json:"time"`
			Data struct {
				Model   string `json:"model"`
				Message struct {
					Source struct {
						Model string `json:"model"`
					} `json:"source"`
				} `json:"message"`
				Usage *struct {
					Input      int64 `json:"inputTokens"`
					Output     int64 `json:"outputTokens"`
					CacheRead  int64 `json:"cacheReadTokens"`
					CacheWrite int64 `json:"cacheWriteTokens"`
					Reasoning  int64 `json:"reasoningTokens"`
				} `json:"usage"`
			} `json:"data"`
		}
		if json.Unmarshal(line, &v) != nil {
			return
		}
		if v.Type == "request/header" && v.Data.Model != "" {
			model = v.Data.Model
		}
		u := v.Data.Usage
		if v.Type != "assistant/message" || u == nil {
			return
		}
		used := v.Data.Message.Source.Model
		if used == "" {
			used = model
		}
		day := time.UnixMilli(v.Time).UTC().Format(time.DateOnly)
		// A forked session starts with a copy of the old events.
		id := strconv.FormatInt(v.Time, 10) + "|" + used + "|" + strconv.FormatInt(u.Input, 10) + "|" + strconv.FormatInt(u.Output, 10)
		output := u.Output + u.Reasoning
		if day < c.since || day > c.until || seen[id] || u.Input+u.CacheRead+u.CacheWrite+output <= 0 || min(u.Input, u.Output, u.CacheRead, u.CacheWrite, u.Reasoning) < 0 {
			return
		}
		seen[id], counted = true, true
		if used == "" {
			used = "unknown"
		}
		row := c.row(day, "dsh", used)
		row.Input += u.Input
		row.CacheRead += u.CacheRead
		row.CacheWrite += u.CacheWrite
		row.Output += output
		row.Unpriced += u.Input + u.CacheRead + u.CacheWrite + output
	})
	return counted, err
}

// balance is DeepSeek's documented GET /user/balance.
func balance(ctx context.Context, o Options) ([]Balance, error) {
	url := o.BalanceURL
	if url == "" {
		url = "https://api.deepseek.com/user/balance"
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+o.DeepSeekKey)
	client := o.Client
	if client == nil {
		// The key must not follow a redirect.
		client = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, errors.New("status " + res.Status)
	}
	var v struct {
		Infos []struct {
			Currency string `json:"currency"`
			Total    string `json:"total_balance"`
		} `json:"balance_infos"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<16)).Decode(&v); err != nil {
		return nil, err
	}
	var out []Balance
	for _, i := range v.Infos {
		total, err := strconv.ParseFloat(i.Total, 64)
		if err != nil || (i.Currency != "USD" && i.Currency != "CNY") {
			return out, errors.New("unexpected balance")
		}
		out = append(out, Balance{"DeepSeek", i.Currency, total})
	}
	return out, nil
}
