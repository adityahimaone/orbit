package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"maps"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"syscall"
	"time"

	"github.com/adityahimaone/orbit/internal/agent"
	"github.com/adityahimaone/orbit/internal/link"
	"github.com/adityahimaone/orbit/internal/usage"
)

const deepSeekKey = "DEEPSEEK_API_KEY"

// usageSettings is usage.json, beside the key. It is there only after "usage on". It is not part
// of link.json, which Orbit can change: it names a command that this computer runs.
type usageSettings struct {
	T3   []string `json:"t3,omitempty"`
	Path string   `json:"path,omitempty"` // of the terminal that typed "usage on"; a login service has a shorter one
}

func usageFile(p link.Places) string { return filepath.Join(filepath.Dir(p.Key), "usage.json") }

func readUsageSettings(p link.Places) (s usageSettings, on bool, err error) {
	b, err := os.ReadFile(usageFile(p))
	if errors.Is(err, fs.ErrNotExist) {
		return s, false, nil
	}
	if err != nil {
		return s, false, err
	}
	return s, true, json.Unmarshal(b, &s)
}

func collectUsage(ctx context.Context, p link.Places, s usageSettings) (usage.Report, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return usage.Report{}, err
	}
	key, _, err := link.Store(p).Get(deepSeekKey)
	if err != nil {
		return usage.Report{}, err
	}
	if len(s.T3) == 0 {
		if found, err := exec.LookPath("t3"); err == nil {
			s.T3 = []string{found}
		}
	}
	return usage.Collect(ctx, usage.Options{Home: home, DSHHome: os.Getenv("DSH_HOME"), T3: s.T3, Path: s.Path, DeepSeekKey: key, Now: time.Now()}), nil
}

func sendUsage(ctx context.Context, p link.Places, r usage.Report) error {
	cfg, err := connection(p)
	if err != nil {
		return err
	}
	var reply struct{}
	return agent.Post(ctx, cfg, "usage", map[string]any{"usage": r}, &reply)
}

func assistantUsage(p link.Places, args []string) error {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	s, _, err := readUsageSettings(p)
	if err != nil {
		return fmt.Errorf("%s: %w", usageFile(p), err)
	}
	send := false
	switch {
	case len(args) == 0:
	case len(args) == 1 && args[0] == "--send":
		send = true
	case len(args) == 1 && args[0] == "off":
		if err := os.Remove(usageFile(p)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		fmt.Println("Usage is no longer sent. What Orbit already has stays until it is replaced.")
		return nil
	case args[0] == "on":
		return usageOn(p, args[1:])
	default:
		return errors.New("see orbit-link help for the usage command")
	}
	r, err := collectUsage(ctx, p, s)
	if err != nil {
		return err
	}
	printUsage(r)
	if !send {
		fmt.Println("\nNothing was sent.")
		return nil
	}
	if err := sendUsage(ctx, p, r); err != nil {
		return err
	}
	fmt.Println("\nSent. See the Costs page.")
	return nil
}

func usageOn(p link.Places, args []string) error {
	s := usageSettings{Path: os.Getenv("PATH")}
	if len(args) > 0 {
		if args[0] != "--t3" || len(args) < 2 {
			return errors.New("for example: orbit-link usage on --t3 npx -y t3@0.1.18")
		}
		s.T3 = args[1:]
	} else if _, err := exec.LookPath("t3"); err == nil {
		s.T3 = []string{"t3"}
	}
	if len(s.T3) > 0 {
		found, err := exec.LookPath(s.T3[0])
		if err != nil {
			return fmt.Errorf("%s was not found: %w", s.T3[0], err)
		}
		if found, err = filepath.Abs(found); err != nil {
			return err
		}
		s.T3 = append([]string{found}, s.T3[1:]...)
	}
	// Fails now, in front of the owner, and not later in a log.
	if _, err := connection(p); err != nil {
		return err
	}
	b, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(usageFile(p)), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(usageFile(p), b, 0o600); err != nil {
		return err
	}
	fmt.Println("Orbit Link now sends token counts and cost estimates every 30 minutes, never prompts or replies.")
	if len(s.T3) == 0 {
		fmt.Println(`No "t3" command was found, so Claude Code, Codex, Antigravity and the others that T3 Code counts are missing. See orbit-link help.`)
	}
	fmt.Println("Check what goes out with: orbit-link usage")
	return nil
}

// keepSendingUsage runs beside the connection. It looks for usage.json each time, so that "usage
// on" needs no restart.
func keepSendingUsage(ctx context.Context, p link.Places) {
	wait := time.NewTimer(time.Minute)
	defer wait.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-wait.C:
		}
		s, on, err := readUsageSettings(p)
		if on && err == nil {
			var r usage.Report
			if r, err = collectUsage(ctx, p, s); err == nil {
				err = sendUsage(ctx, p, r)
			}
		}
		if err != nil && ctx.Err() == nil {
			slog.Warn("usage was not sent", "error", err)
		}
		wait.Reset(30 * time.Minute)
	}
}

func printUsage(r usage.Report) {
	type sum struct {
		tokens, unpriced int64
		cost             float64
	}
	by := map[string]*sum{}
	for _, t := range r.Tools {
		by[t.Tool] = &sum{}
	}
	for _, row := range r.Rows {
		s := by[row.Tool]
		if s == nil {
			s = &sum{}
			by[row.Tool] = s
		}
		s.tokens += row.Input + row.CacheRead + row.CacheWrite + row.Output
		s.unpriced += row.Unpriced
		s.cost += row.Cost
	}
	sessions := map[string]int64{}
	for _, t := range r.Tools {
		sessions[t.Tool] = t.Sessions
	}
	if len(by) == 0 {
		fmt.Println("No usage found.")
	}
	for _, name := range slices.Sorted(maps.Keys(by)) {
		s := by[name]
		fmt.Printf("%-16s %6d sessions %14d tokens   USD %.2f", name, sessions[name], s.tokens, s.cost)
		if s.unpriced > 0 {
			fmt.Printf("   (%d tokens without a price)", s.unpriced)
		}
		fmt.Println()
	}
	for _, b := range r.Balances {
		fmt.Printf("%s balance: %s %.2f\n", b.Name, b.Currency, b.Total)
	}
	for _, problem := range r.Problems {
		fmt.Printf("missing: %s (%s)\n", problem.Tool, problem.Code)
	}
}
