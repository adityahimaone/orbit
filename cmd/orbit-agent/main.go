// Command orbit-agent pushes the devices and services snapshots to Orbit. It only makes outgoing
// requests.
//
//	orbit-agent          push every minute
//	orbit-agent -once    push once and exit (for checking the setup)
//	orbit-agent -demo    send sample devices (local development)
package main

import (
	"context"
	"errors"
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
	var timers []string
	units, err := agent.UnitList(env("ORBIT_UNITS", ""))
	if err == nil {
		timers, err = agent.UnitList(env("ORBIT_TIMERS", ""))
	}
	if err != nil {
		slog.Error("ORBIT_UNITS or ORBIT_TIMERS: " + err.Error())
		os.Exit(1)
	}
	if *demo {
		sources = agent.Demo()
	}
	var pinger *agent.Pinger
	// Sends the devices with the pings since last time. It says whether somebody watches.
	devices := func(ctx context.Context) (time.Time, bool, error) {
		body := map[string]any{}
		for name, part := range agent.Snapshot(ctx, sources) {
			body[name] = part
		}
		if pinger != nil {
			if net := pinger.Take(); net != nil {
				body["net"] = net
			}
		}
		return agent.PushWatched(ctx, cfg, "devices", body)
	}
	watched := false
	push := func(ctx context.Context) error {
		cronAt, watch, err := devices(ctx)
		watched = watch
		// Two requests, so a token without the services scope still delivers the devices.
		var more error
		if *demo {
			_, more = agent.Push(ctx, cfg, "services", map[string]any{"services": agent.DemoServices()})
		} else if len(units)+len(timers) > 0 {
			_, more = agent.Push(ctx, cfg, "services", map[string]any{"services": agent.Services(ctx, units, timers)})
		}
		if err = errors.Join(err, more); err != nil {
			return err
		}
		// systemd sets this from RuntimeDirectory=.
		return agent.Mark(os.Getenv("RUNTIME_DIRECTORY"), cronAt, time.Now())
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if !*once && !*demo && env("ORBIT_PING", "1") != "0" {
		pinger = agent.NewPinger(env("ORBIT_TAILSCALE_BIN", "tailscale"))
		go pinger.Run(ctx)
	}
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	quick := time.NewTicker(10 * time.Second)
	defer quick.Stop()
	for {
		err := push(ctx)
		if err != nil && ctx.Err() == nil {
			slog.Error(err.Error())
		}
		if *once {
			if err != nil {
				os.Exit(1)
			}
			return
		}
	wait:
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				break wait
			case <-quick.C:
				// Somebody is looking: the charts move every ten seconds until they leave.
				if watched {
					if _, watch, err := devices(ctx); err == nil {
						watched = watch
					}
				}
			}
		}
	}
}
