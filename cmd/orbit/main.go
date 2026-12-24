// Command orbit serves the control plane.
//
//	orbit serve       run the server
//	orbit bootstrap   print a one-time code to register the first passkey
//	orbit verify      check the audit hash chain
package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/adityahimaone/orbit/internal/audit"
	"github.com/adityahimaone/orbit/internal/auth"
	"github.com/adityahimaone/orbit/internal/config"
	"github.com/adityahimaone/orbit/internal/httpapi"
	"github.com/adityahimaone/orbit/internal/module"
	"github.com/adityahimaone/orbit/internal/modules/cloudflare"
	"github.com/adityahimaone/orbit/internal/modules/devices"
	"github.com/adityahimaone/orbit/internal/modules/github"
	"github.com/adityahimaone/orbit/internal/modules/renewal"
	"github.com/adityahimaone/orbit/internal/store"
	"github.com/adityahimaone/orbit/web"
)

func main() {
	if err := run(); err != nil {
		slog.Error(err.Error())
		os.Exit(1)
	}
}

func run() error {
	cmd := "serve"
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	db, err := store.Open(cfg.DBPath)
	if err != nil {
		return err
	}
	defer db.Close()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	log := audit.Log{DB: db}

	switch cmd {
	case "bootstrap":
		code, err := auth.NewBootstrapCode(ctx, db)
		if err != nil {
			return err
		}
		if err := log.Add(ctx, "cli", "bootstrap.code", ""); err != nil {
			return err
		}
		fmt.Printf("One-time code (10 minutes):\n%s\n", code)
		return nil
	case "verify":
		if err := log.Verify(ctx); err != nil {
			return err
		}
		fmt.Println("audit chain ok")
		return nil
	case "serve":
	default:
		return fmt.Errorf("unknown command %q", cmd)
	}

	passkeys, err := auth.NewPasskeys(db, cfg.RPID, cfg.Origin)
	if err != nil {
		return err
	}
	hub := httpapi.NewHub()
	reg := &module.Registry{DB: db, Changed: hub.Publish}
	nodes := devices.New(devices.Options{
		DB:           db,
		TailscaleBin: cfg.TailscaleBin, TailmonURL: cfg.TailmonURL, TailmonToken: cfg.TailmonToken, Demo: cfg.Demo,
		Important: strings.FieldsFunc(cmp(os.Getenv("ORBIT_IMPORTANT_NODES"), demoImportant(cfg.Demo)), func(r rune) bool { return r == ',' || r == ' ' }),
	}, reg)
	if err := nodes.Seed(ctx, reg.Record); err != nil {
		return err
	}
	reg.Register(nodes)
	reg.Register(cloudflare.New(cloudflare.Options{Token: cfg.CFToken, AccountID: cfg.CFAccountID, ExtraHosts: cfg.ExtraHosts, Demo: cfg.Demo}, reg))
	reg.Register(github.New(cfg.GitHubToken, cfg.Demo, reg))
	renewals := &renewal.Module{DB: db, Demo: cfg.Demo}
	if err := renewals.Seed(ctx); err != nil {
		return err
	}
	reg.Register(renewals)
	static, err := fs.Sub(web.Dist, "dist")
	if err != nil {
		return err
	}
	s := &httpapi.Server{
		Origin: cfg.Origin, Secure: strings.HasPrefix(cfg.Origin, "https://"), Demo: cfg.Demo,
		Sessions: auth.Sessions{DB: db}, Pin: auth.Pin{DB: db, Pepper: []byte(cfg.PinPepper)},
		Passkeys: passkeys, Audit: log, Registry: reg, Static: static, Hub: hub,
		Integrations: []httpapi.Integration{
			{ID: "tailscale", Name: "Tailscale", Configured: true, Env: "perintah tailscale di server", Scope: "status --json, baca saja"},
			{ID: "tailmon", Name: "Tailmon", Configured: cfg.TailmonURL != "", Env: "ORBIT_TAILMON_URL, ORBIT_TAILMON_TOKEN", Scope: "GET /api/devices.json"},
			{ID: "cloudflare", Name: "Cloudflare", Configured: cfg.CFToken != "", Env: "ORBIT_CF_TOKEN, ORBIT_CF_ACCOUNT_ID", Scope: "Zone, DNS, Workers Scripts, R2: Read"},
			{ID: "github", Name: "GitHub", Configured: cfg.GitHubToken != "", Env: "ORBIT_GITHUB_TOKEN", Scope: "Metadata, Pull requests, Actions, Dependabot alerts: Read"},
		},
	}
	if !cfg.Dev {
		s.Access = httpapi.AccessCheck{Access: &auth.Access{TeamDomain: cfg.AccessTeamDomain, Aud: cfg.AccessAud}}
	} else {
		slog.Warn("dev mode: Cloudflare Access validation is off")
	}
	go reg.Run(ctx)
	srv := &http.Server{Addr: cfg.Addr, Handler: s.Handler(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, IdleTimeout: 2 * time.Minute}
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := srv.Shutdown(sctx); err != nil {
			srv.Close()
		}
	}()
	slog.Info("orbit listening", "addr", cfg.Addr)
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func cmp(v, def string) string {
	if v != "" {
		return v
	}
	return def
}

func demoImportant(demo bool) string {
	if demo {
		return "vps-sg,tokyo"
	}
	return ""
}
