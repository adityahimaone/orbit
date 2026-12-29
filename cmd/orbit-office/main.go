// Command orbit-office sends the owner's open work items from tools that only the office
// network reaches to Orbit. It is separate from orbit-link on purpose: it has no connection
// that Orbit can use to ask this computer for anything.
//
//	orbit-office connect ADDRESS CODE   set everything up; Orbit shows this line, code included
//	orbit-office connect                check the setup, fill in what is missing, and update the program
//	orbit-office -dry-run               print what would be sent, and send nothing
//	orbit-office -once                  send once and exit
//	orbit-office uninstall              stop, and do not start again
//	orbit-office                        run: reads every 15 minutes while the VPN is connected
//
// It keeps settings in ~/.config/orbit-office.env, or the file named with -env, and secrets in the
// Keychain. Titles and descriptions are only sent for a plugin that is allowed to in Orbit.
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
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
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

// A variable, so that a test needs no Keychain.
var store = func() link.Secrets {
	p, _ := link.Where()
	return link.Store(p)
}

// access finds the service token that opens Cloudflare Access: the one of this program, or the one
// Orbit Link already has on this computer. That one is read each time and not copied, so it has one
// place to be replaced. It only goes to the Orbit it was made for.
func access(address string) (id, key string, err error) {
	if id = strings.TrimSpace(os.Getenv(link.AccessID)); id != "" {
		if key, err = secret(link.AccessSecret); key != "" || err != nil {
			return id, key, err
		}
	}
	if !link.Desktop {
		return "", "", nil
	}
	own, _, err := store().Get(link.OrbitURL)
	if err != nil || !same(own, address) {
		return "", "", err
	}
	if id, _, err = store().Get(link.AccessID); err != nil || id == "" {
		return "", "", err
	}
	key, _, err = store().Get(link.AccessSecret)
	return id, key, err
}

func same(a, b string) bool {
	x, errX := url.Parse(link.Address(a))
	y, errY := url.Parse(link.Address(b))
	return errX == nil && errY == nil && x.Host != "" && x.Host == y.Host && x.Scheme == y.Scheme
}

func setting(k string) string { return strings.TrimSpace(os.Getenv(k)) }

// origin is where GitLab lives, from any address of it that names the owner's page.
func origin(address string) string {
	base, _, _ := strings.Cut(address, "/users/")
	return strings.TrimRight(base, "/")
}

var errSetup = errors.New("not set up yet: run orbit-office connect")

// config reads what connect saved. A plugin without a sign-in is left out, and Orbit says so.
func config() (orbit office.Orbit, sources []office.Source, route office.Route, err error) {
	if route, err = office.ParseRoute(setting("ORBIT_OFFICE_VPN")); err != nil {
		return
	}
	orbit = office.Orbit{URL: setting(link.OrbitURL), Company: setting("ORBIT_OFFICE_COMPANY")}
	client := route.Client()
	if boards := setting("TAIGA_BOARDS"); boards != "" {
		server, projects, e := office.Boards(boards)
		if e != nil {
			err = e
			return
		}
		password, e := secret("TAIGA_PASSWORD")
		if e != nil {
			err = e
			return
		}
		if password != "" && setting("TAIGA_USERNAME") != "" {
			sources = append(sources, office.Taiga{URL: server, Username: setting("TAIGA_USERNAME"), Password: password, Projects: projects, Client: client, Known: map[string]office.Known{}})
		}
	}
	if server := origin(setting("GITLAB_URL")); server != "" {
		token, e := secret("GITLAB_TOKEN")
		if e != nil {
			err = e
			return
		}
		if token != "" {
			sources = append(sources, office.GitLab{URL: server, Token: token, Client: client})
		}
	}
	return
}

// credentials are only needed to talk to Orbit, so a dry run works without them.
func credentials(o *office.Orbit) error {
	if o.Company == "" {
		return errSetup
	}
	if err := secure(o.URL); err != nil {
		return err
	}
	var err error
	if o.Token, err = secret("ORBIT_OFFICE_TOKEN"); err != nil {
		return err
	}
	if o.Token == "" {
		return errSetup
	}
	o.AccessClientID, o.AccessSecret, err = access(o.URL)
	return err
}

func secure(address string) error {
	u, err := url.Parse(address)
	if err != nil || u.Host == "" || (u.Scheme != "https" && u.Hostname() != "localhost") {
		return errors.New("the address of Orbit must start with https://")
	}
	return nil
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
	if *env == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return err
		}
		*env = filepath.Join(home, ".config", "orbit-office.env")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	switch flag.Arg(0) {
	case "":
	case "uninstall":
		return uninstall()
	case "connect":
		return connect(ctx, *env, flag.Args()[1:], terminal{bufio.NewReader(os.Stdin)})
	default:
		return fmt.Errorf("unknown command %q: use connect or uninstall", flag.Arg(0))
	}
	if err := load(*env); errors.Is(err, os.ErrNotExist) {
		return errSetup
	} else if err != nil {
		return err
	}
	orbit, sources, route, err := config()
	if err != nil {
		return err
	}
	if err := credentials(&orbit); err != nil && !*dry {
		return err
	}
	if setting("ORBIT_OFFICE_TITLES") != "" {
		slog.Info("ORBIT_OFFICE_TITLES is not used any more: Orbit, Office has a switch for each plugin")
	}
	if *dry {
		return preview(ctx, orbit, sources, route)
	}
	w := &worker{orbit: orbit, sources: sources, step: route.Step, turns: map[string]*turn{}}
	if *once {
		// The first hello is also how it learns which plugins there are.
		return w.round(ctx)
	}
	// Away from the VPN there is nothing to report, only that this computer runs. One connection a
	// minute finds out when it is back.
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for last := ""; ; {
		said := ""
		if err := w.round(ctx); err != nil {
			said = err.Error()
		}
		// The same trouble every minute is one line in the log.
		if said != last && said != "" && ctx.Err() == nil {
			slog.Error(said)
		}
		last = said
		select {
		case <-ctx.Done():
			return nil
		case <-tick.C:
		}
	}
}

// preview prints what would leave. Titles and descriptions are in it when Orbit allows them.
func preview(ctx context.Context, orbit office.Orbit, sources []office.Source, route office.Route) error {
	allowed := map[string]office.Plugin{}
	if orbit.Token != "" {
		var err error
		if allowed, err = orbit.Hello(ctx, nil); err != nil {
			fmt.Fprintln(os.Stderr, "Orbit did not answer, so titles and descriptions are left out:", err)
		}
	}
	var failed error
	for _, s := range sources {
		if err := route.Reachable(ctx, s.Address()); err != nil {
			failed = errors.Join(failed, fmt.Errorf("%s: %w", s.Kind(), err))
			continue
		}
		report, err := office.Collect(ctx, orbit.Company, s, allowed[s.Kind()].Content, time.Now())
		out := json.NewEncoder(os.Stdout)
		out.SetIndent("", "  ")
		failed = errors.Join(failed, err, out.Encode(report))
	}
	return failed
}

// turn is what the last read of a plugin was like.
type turn struct {
	next    time.Time
	content bool
	refused bool
}

type worker struct {
	orbit   office.Orbit
	sources []office.Source
	step    func(ctx context.Context, address string) string
	turns   map[string]*turn
	missing []string // plugins in Orbit that have no sign-in here
}

// round says hello and reads every source whose time has come.
func (w *worker) round(ctx context.Context) error {
	steps := map[string]string{}
	for _, kind := range w.missing {
		steps[kind] = "no_setup"
	}
	for _, s := range w.sources {
		steps[s.Kind()] = w.step(ctx, s.Address())
	}
	plugins, err := w.orbit.Hello(ctx, steps)
	if err != nil {
		// Without an answer it is not known what may be sent, so nothing is.
		return err
	}
	w.missing = nil
	for kind := range plugins {
		if steps[kind] == "" || steps[kind] == "no_setup" {
			w.missing = append(w.missing, kind)
		}
	}
	var failed error
	for _, s := range w.sources {
		kind := s.Kind()
		p, wanted := plugins[kind]
		if !wanted || steps[kind] != "ready" {
			continue
		}
		t := w.turns[kind]
		if t == nil {
			t = &turn{}
			w.turns[kind] = t
		}
		// Allowed since the last read: the items that Orbit has lack their words, so read them now.
		// Not after a refused password, which must rest.
		if p.Content != t.content && !t.refused {
			t.next = time.Time{}
		}
		// Without the monotonic clock, which stands still while a Mac sleeps.
		if time.Now().Round(0).Before(t.next) {
			continue
		}
		report, read := office.Collect(ctx, w.orbit.Company, s, p.Content, time.Now())
		sent := w.orbit.Push(ctx, report)
		if read != nil {
			failed = errors.Join(failed, fmt.Errorf("%s: could not read: %w", kind, read))
		}
		if sent != nil {
			failed = errors.Join(failed, fmt.Errorf("%s: not sent: %w", kind, sent))
		}
		*t = turn{time.Now().Round(0).Add(wait(read, sent)), p.Content, errors.Is(read, office.ErrAuth)}
	}
	return failed
}

func main() {
	if err := run(); err != nil {
		slog.Error(err.Error())
		os.Exit(1)
	}
}
