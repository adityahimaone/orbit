// Command orbit-office sends the owner's open work items from tools that only the office
// network reaches to Orbit. It is separate from orbit-link on purpose: it has no connection
// that Orbit can use to ask this computer for anything.
//
//	orbit-office set NAME    keep a password or token in the Keychain
//	orbit-office -dry-run    print what would be sent, and send nothing
//	orbit-office -once       send once and exit
//	orbit-office install     start now and at every login (Mac)
//	orbit-office uninstall   stop, and do not start again
//	orbit-office             run: reads every 15 minutes while the VPN is connected
//
// Settings are in ~/.config/orbit-office.env, or the file named with -env.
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
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/adityahimaone/orbit/internal/link"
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

// secret looks in the settings first, for a server without a store, and then in the Keychain.
func secret(name string) (string, error) {
	if v := strings.TrimSpace(os.Getenv(name)); v != "" || !link.Desktop {
		return v, nil
	}
	v, _, err := store().Get(prefix + name)
	return v, err
}

// Orbit Link keeps its own secrets in the same place, some under the same name.
const prefix = "OFFICE_"

var secrets = []string{"ORBIT_OFFICE_TOKEN", "CF_ACCESS_CLIENT_SECRET", "TAIGA_PASSWORD", "GITLAB_TOKEN"}

func store() link.Secrets {
	p, _ := link.Where()
	return link.Store(p)
}

func set(name string) error {
	if !slices.Contains(secrets, name) {
		return errors.New("name one of " + strings.Join(secrets, ", "))
	}
	if !link.Desktop {
		return errors.New("this system has no store for secrets: put it in the settings file")
	}
	fmt.Printf("%s: ", name)
	line, err := quiet(func() (string, error) { return bufio.NewReader(os.Stdin).ReadString('\n') })
	if line = strings.TrimSpace(line); line == "" {
		return errors.Join(err, errors.New("no value, nothing saved"))
	}
	return store().Set(prefix+name, line)
}

func config() (orbit office.Orbit, sources []office.Source, route office.Route, err error) {
	v := func(k string) string { return strings.TrimSpace(os.Getenv(k)) }
	need := func(k string) string {
		value, e := secret(k)
		if value == "" && e == nil {
			e = fmt.Errorf("%s has no value: run orbit-office set %s", k, k)
		}
		err = errors.Join(err, e)
		return value
	}
	if route, err = office.ParseRoute(v("ORBIT_OFFICE_VPN")); err != nil {
		return
	}
	orbit = office.Orbit{URL: v("ORBIT_URL"), Company: v("ORBIT_OFFICE_COMPANY"), AccessClientID: v("CF_ACCESS_CLIENT_ID")}
	if orbit.Company == "" {
		err = errors.New("set ORBIT_OFFICE_COMPANY in the settings file")
		return
	}
	titles, client := v("ORBIT_OFFICE_TITLES") == "1", route.Client()
	if boards := v("TAIGA_BOARDS"); boards != "" {
		server, projects, e := office.Boards(boards)
		if e != nil {
			err = e
			return
		}
		if v("TAIGA_USERNAME") == "" {
			err = errors.New("set TAIGA_USERNAME in the settings file")
			return
		}
		sources = append(sources, office.Taiga{URL: server, Username: v("TAIGA_USERNAME"), Password: need("TAIGA_PASSWORD"), Projects: projects, Titles: titles, Client: client})
	}
	if url, _, _ := strings.Cut(v("GITLAB_URL"), "/users/"); url != "" {
		sources = append(sources, office.GitLab{URL: url, Token: need("GITLAB_TOKEN"), Titles: titles, Client: client})
	}
	if len(sources) == 0 {
		err = errors.New("set TAIGA_BOARDS or GITLAB_URL in the settings file")
	}
	return
}

// credentials are only needed to send, so a dry run works without them.
func credentials(o *office.Orbit) error {
	if !strings.HasPrefix(o.URL, "https://") && !strings.HasPrefix(o.URL, "http://localhost") {
		return errors.New("ORBIT_URL must start with https://")
	}
	var err, more error
	o.Token, err = secret("ORBIT_OFFICE_TOKEN")
	if o.AccessClientID != "" {
		o.AccessSecret, more = secret("CF_ACCESS_CLIENT_SECRET")
	}
	if err = errors.Join(err, more); err == nil && o.Token == "" {
		err = errors.New("ORBIT_OFFICE_TOKEN has no value: run orbit-office set ORBIT_OFFICE_TOKEN")
	}
	return err
}

const (
	every = 15 * time.Minute
	// A wrong password tried again and again can lock the account.
	afterRefusal = 6 * time.Hour
	afterFailure = 5 * time.Minute
)

// wait is how long a source rests after one try.
func wait(read, sent error) time.Duration {
	switch {
	case errors.Is(read, office.ErrAuth):
		return afterRefusal
	case sent != nil:
		return afterFailure
	}
	return every
}

func run() error {
	env := flag.String("env", "", "settings file, readable by you only")
	once := flag.Bool("once", false, "send once and exit")
	dry := flag.Bool("dry-run", false, "print what would be sent")
	flag.Parse()
	if flag.Arg(0) == "set" {
		return set(flag.Arg(1))
	}
	if flag.Arg(0) == "uninstall" {
		return uninstall()
	}
	if *env == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return err
		}
		*env = filepath.Join(home, ".config", "orbit-office.env")
	}
	if err := load(*env); err != nil {
		return err
	}
	orbit, sources, route, err := config()
	if err != nil {
		return err
	}
	if !*dry {
		if err := credentials(&orbit); err != nil {
			return err
		}
	}
	switch flag.Arg(0) {
	case "":
	case "install":
		// Only after the settings were read, so a mistake shows here and not in a log.
		return install(*env)
	default:
		return fmt.Errorf("unknown command %q", flag.Arg(0))
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	one := func(s office.Source) (read, sent error) {
		report, read := office.Collect(ctx, orbit.Company, s, time.Now())
		if read != nil {
			slog.Error(s.Kind()+": could not read", "error", read)
		}
		if *dry {
			out := json.NewEncoder(os.Stdout)
			out.SetIndent("", "  ")
			return read, out.Encode(report)
		}
		if sent = orbit.Push(ctx, report); sent != nil {
			slog.Error(s.Kind()+": not sent", "error", sent)
		}
		return read, sent
	}
	if *once || *dry {
		var failed error
		for _, s := range sources {
			if err := route.Reachable(ctx, s.Address()); err != nil {
				failed = errors.Join(failed, fmt.Errorf("%s: %w", s.Kind(), err))
				continue
			}
			read, sent := one(s)
			failed = errors.Join(failed, read, sent)
		}
		return failed
	}
	// Away from the VPN there is nothing to report: Orbit marks the data as old by itself. One
	// connection a minute finds out when it is back.
	next := map[string]time.Time{}
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		for _, s := range sources {
			// Without the monotonic clock, which stands still while a Mac sleeps.
			if now := time.Now().Round(0); now.Before(next[s.Kind()]) || route.Reachable(ctx, s.Address()) != nil {
				continue
			}
			read, sent := one(s)
			next[s.Kind()] = time.Now().Round(0).Add(wait(read, sent))
		}
		select {
		case <-ctx.Done():
			return nil
		case <-tick.C:
		}
	}
}

func main() {
	if err := run(); err != nil {
		slog.Error(err.Error())
		os.Exit(1)
	}
}
