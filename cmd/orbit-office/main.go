// Command orbit-office sends the owner's open work items from tools that only the office
// network reaches to Orbit. It is separate from orbit-link on purpose: it has no connection
// that Orbit can use to ask this computer for anything.
//
//	orbit-office -env FILE            send every 15 minutes
//	orbit-office -env FILE -once      send once and exit
//	orbit-office -env FILE -dry-run   print what would be sent, and send nothing
//
// Check that your employer allows it before you run it.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/adityahimaone/orbit/internal/office"
)

// load reads KEY=value lines. The file holds passwords, so nobody else may be able to read it.
func load(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return err
	}
	if runtime.GOOS != "windows" && info.Mode().Perm()&0o077 != 0 {
		return fmt.Errorf("others can read %s: run chmod 600 on it", path)
	}
	lines := bufio.NewScanner(f)
	for lines.Scan() {
		line := strings.TrimSpace(lines.Text())
		key, value, ok := strings.Cut(line, "=")
		if ok && !strings.HasPrefix(line, "#") {
			if err := os.Setenv(strings.TrimSpace(key), strings.TrimSpace(value)); err != nil {
				return err
			}
		}
	}
	return lines.Err()
}

func config() (office.Orbit, []office.Source, error) {
	v := func(k string) string { return strings.TrimSpace(os.Getenv(k)) }
	orbit := office.Orbit{URL: v("ORBIT_URL"), Token: v("ORBIT_OFFICE_TOKEN"), Company: v("ORBIT_OFFICE_COMPANY"), AccessClientID: v("CF_ACCESS_CLIENT_ID"), AccessSecret: v("CF_ACCESS_CLIENT_SECRET")}
	if orbit.Company == "" {
		return orbit, nil, errors.New("set ORBIT_OFFICE_COMPANY")
	}
	titles := v("ORBIT_OFFICE_TITLES") == "1"
	var sources []office.Source
	if url := v("TAIGA_URL"); url != "" {
		t := office.Taiga{URL: url, Username: v("TAIGA_USERNAME"), Password: v("TAIGA_PASSWORD"), Project: v("TAIGA_PROJECT"), Titles: titles}
		if t.Username == "" || t.Password == "" || t.Project == "" {
			return orbit, nil, errors.New("Taiga needs TAIGA_USERNAME, TAIGA_PASSWORD and TAIGA_PROJECT")
		}
		sources = append(sources, t)
	}
	if url := v("GITLAB_URL"); url != "" {
		g := office.GitLab{URL: url, Token: v("GITLAB_TOKEN"), Titles: titles}
		if g.Token == "" {
			return orbit, nil, errors.New("GitLab needs GITLAB_TOKEN (scope read_api)")
		}
		sources = append(sources, g)
	}
	if len(sources) == 0 {
		return orbit, nil, errors.New("set TAIGA_URL or GITLAB_URL")
	}
	for _, k := range []string{"TAIGA_URL", "GITLAB_URL"} {
		if strings.HasPrefix(v(k), "http://") {
			slog.Warn(k + " is not encrypted: the sign-in can be read by others on that network")
		}
	}
	return orbit, sources, nil
}

func main() {
	env := flag.String("env", "", "file with the settings, readable by you only")
	once := flag.Bool("once", false, "send once and exit")
	dry := flag.Bool("dry-run", false, "print what would be sent")
	flag.Parse()
	fail := func(err error) {
		slog.Error(err.Error())
		os.Exit(1)
	}
	if *env != "" {
		if err := load(*env); err != nil {
			fail(err)
		}
	}
	orbit, sources, err := config()
	if err != nil {
		fail(err)
	}
	if !*dry && (orbit.Token == "" || !(strings.HasPrefix(orbit.URL, "https://") || strings.HasPrefix(orbit.URL, "http://localhost"))) {
		fail(errors.New("set ORBIT_URL (https) and ORBIT_OFFICE_TOKEN"))
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	send := func() (ok bool) {
		ok = true
		for _, s := range sources {
			report, err := office.Collect(ctx, orbit.Company, s, time.Now())
			if err != nil {
				slog.Error(s.Kind()+": could not read", "error", err)
				ok = false
			}
			if *dry {
				out := json.NewEncoder(os.Stdout)
				out.SetIndent("", "  ")
				_ = out.Encode(report)
				continue
			}
			if err := orbit.Push(ctx, report); err != nil {
				slog.Error(s.Kind()+": not sent", "error", err)
				ok = false
			}
		}
		return ok
	}
	if *once || *dry {
		if !send() {
			os.Exit(1)
		}
		return
	}
	tick := time.NewTicker(15 * time.Minute)
	defer tick.Stop()
	for {
		send()
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
