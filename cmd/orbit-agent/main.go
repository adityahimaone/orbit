// Command orbit-agent pushes the devices snapshot to Orbit. It only makes outgoing
// requests.
//
//	orbit-agent          push every minute
//	orbit-agent -once    push once and exit (for checking the setup)
//	orbit-agent -demo    send sample devices (local development)
package main

import (
	"context"
	"flag"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/adityahimaone/orbit/internal/agent"
)

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func main() {
	once := flag.Bool("once", false, "push once and exit")
	demo := flag.Bool("demo", false, "send sample devices")
	flag.Parse()

	cfg := agent.Config{
		URL: env("ORBIT_URL", ""), Token: env("ORBIT_AGENT_TOKEN", ""),
		AccessClientID: env("CF_ACCESS_CLIENT_ID", ""), AccessSecret: env("CF_ACCESS_CLIENT_SECRET", ""),
	}
	if err := cfg.Validate(); err != nil {
		slog.Error(err.Error())
		os.Exit(1)
	}
	sources := map[string]agent.Source{"tailscale": agent.TailscaleStatus(env("ORBIT_TAILSCALE_BIN", "tailscale"))}
	if url := env("ORBIT_TAILMON_URL", ""); url != "" {
		sources["tailmon"] = agent.Tailmon(url, env("ORBIT_TAILMON_TOKEN", ""))
	}
	if *demo {
		sources = agent.Demo()
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		err := agent.Push(ctx, cfg, agent.Snapshot(ctx, sources))
		if err != nil && ctx.Err() == nil {
			slog.Error(err.Error())
		}
		if *once {
			if err != nil {
				os.Exit(1)
			}
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
