package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/signal"
	"path/filepath"

	"github.com/adityahimaone/orbit/internal/link"
)

// scanOnce runs the checks of link.json and prints what they found. Nothing is sent.
func scanOnce(p link.Places) error {
	file, err := link.Read(p.Config)
	if err != nil {
		return err
	}
	if file.Scan == nil {
		return errors.New(`link.json has no "scan" part`)
	}
	if n := file.Scan.Token; n != "" && os.Getenv(n) == "" {
		if v, ok, _ := link.Store(p).Get(n); ok {
			_ = os.Setenv(n, v)
		}
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	dir, err := os.MkdirTemp("", "orbit-scan-state-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	out := json.NewEncoder(os.Stdout)
	out.SetIndent("", "  ")
	return link.NewScanner(*file.Scan, filepath.Join(dir, "scan.json"), nil).Scan(ctx, func(v any) error {
		// The list of exploited CVEs and the package lists are long and not findings.
		switch r := v.(type) {
		case link.Report:
			r.Packages = nil
			return out.Encode(r)
		}
		return nil
	})
}
