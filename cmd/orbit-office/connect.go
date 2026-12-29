package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/adityahimaone/orbit/internal/link"
	"github.com/adityahimaone/orbit/internal/office"
)

// asker is the person at the keyboard.
type asker interface {
	Ask(question string) (string, error)
	Hidden(question string) (string, error)
	Say(text string)
}

type terminal struct{ in *bufio.Reader }

func (t terminal) Say(text string) { fmt.Println(text) }

func (t terminal) Ask(q string) (string, error) {
	fmt.Print(q + ": ")
	line, err := t.in.ReadString('\n')
	line = strings.TrimSpace(line)
	if line == "" && err != nil {
		return "", err
	}
	return line, nil
}

func (t terminal) Hidden(q string) (string, error) {
	return quiet(func() (string, error) { return t.Ask(q) })
}

// saved holds the changes to the settings file until they are written.
type saved struct {
	file    string
	changes [][2]string
}

func (s *saved) set(key, value string) error {
	if strings.ContainsAny(value, "\r\n") {
		return errors.New(key + " has a line break in it")
	}
	s.changes = append(s.changes, [2]string{key, value})
	return os.Setenv(key, value)
}

// secret goes to the Keychain. Where there is none, to the settings file, which only you can read.
func (s *saved) secret(name, value string) error {
	if link.Desktop {
		return store().Set(prefix+name, value)
	}
	return s.set(name, value)
}

// write changes only the lines it has to, so notes and settings made by hand stay.
func (s *saved) write() error {
	if len(s.changes) == 0 {
		return nil
	}
	old, err := os.ReadFile(s.file)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	var lines []string
	if text := strings.TrimRight(string(old), "\n"); text != "" {
		lines = strings.Split(text, "\n")
	}
	for _, c := range s.changes {
		line := c[0] + "=" + c[1]
		at := slices.IndexFunc(lines, func(l string) bool {
			key, _, ok := strings.Cut(l, "=")
			return ok && strings.TrimSpace(key) == c[0]
		})
		if at < 0 {
			lines = append(lines, line)
			continue
		}
		lines[at] = line
	}
	if err := os.MkdirAll(filepath.Dir(s.file), 0o700); err != nil {
		return err
	}
	// Written aside and moved, so that a full disk does not leave half a file.
	next := s.file + ".new"
	if err := os.WriteFile(next, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		return err
	}
	s.changes = nil
	return os.Rename(next, s.file)
}

// connect sets this computer up, or checks and completes a setup that is there. What works stays
// as it is, so it is safe to run again.
func connect(ctx context.Context, env string, args []string, you asker) error {
	if _, err := os.Stat(env); err == nil {
		if err := os.Chmod(env, 0o600); err != nil {
			return err
		}
		if err := load(env); err != nil {
			return err
		}
	}
	s := &saved{file: env}
	if len(args) == 1 || len(args) > 2 {
		return errors.New("copy the whole line from Orbit, Office, Connect")
	}
	var code string
	if len(args) == 2 {
		address := strings.TrimRight(link.Address(args[0]), "/")
		if err := secure(address); err != nil {
			return err
		}
		if old := setting(link.OrbitURL); old != "" && !same(old, address) {
			// The old service token is for another Orbit and must not go to this one.
			if err := s.set(link.AccessID, ""); err != nil {
				return err
			}
		}
		code = args[1]
		if err := s.set(link.OrbitURL, address); err != nil {
			return err
		}
	}
	if setting(link.OrbitURL) == "" {
		return errors.New("make a code first, in Orbit, Office, Connect")
	}
	if err := toOrbit(ctx, s, code, you); err != nil {
		return err
	}
	orbit, _, route, err := config()
	if err != nil {
		return err
	}
	if err := credentials(&orbit); err != nil {
		return err
	}
	plugins, err := orbit.Hello(ctx, nil)
	if err != nil {
		return err
	}
	you.Say("Connected to Orbit.")
	if len(plugins) == 0 {
		return errors.New("this company has no tools yet: add Taiga or GitLab in Orbit, Office, then run orbit-office connect")
	}
	for _, kind := range []string{"gitlab", "taiga"} {
		p, ok := plugins[kind]
		if !ok {
			continue
		}
		set := map[string]func(context.Context, *saved, string, office.Route, asker) error{"gitlab": gitlab, "taiga": taiga}[kind]
		if err := set(ctx, s, p.Link, route, you); err != nil {
			return fmt.Errorf("%s: %w. What worked is saved: run orbit-office connect to go on", kind, err)
		}
		if err := s.write(); err != nil {
			return err
		}
		if !p.Content {
			you.Say("  Titles and descriptions stay here until you allow them in Orbit, Office.")
		}
	}
	bin, err := keep()
	if err != nil {
		return err
	}
	if err := install(bin, env); errors.Is(err, errManual) {
		you.Say("Ready. Start it with: " + bin)
		return nil
	} else if err != nil {
		return err
	}
	you.Say("Running, now and at every login. Orbit shows your items within a minute or two.")
	return nil
}

var errManual = errors.New("starting at login is only built for the Mac")

// toOrbit makes sure there is a token for Orbit and a way through Cloudflare Access.
func toOrbit(ctx context.Context, s *saved, code string, you asker) error {
	address := setting(link.OrbitURL)
	id, key, err := access(address)
	if err != nil {
		return err
	}
	if id == "" || key == "" {
		you.Say("Orbit Link is not set up on this computer, so Orbit needs a service token of Cloudflare Access.\nMake one in Zero Trust, Access, Service credentials, and allow it for the agent application.")
		if id, err = you.Ask("Client ID"); err != nil {
			return err
		}
		if key, err = you.Hidden("Client secret (not shown)"); err != nil {
			return err
		}
		if id == "" || key == "" {
			return errors.New("both values are needed")
		}
	} else if setting(link.AccessID) == "" {
		you.Say("Using the Cloudflare Access token that Orbit Link has on this computer.")
	}
	if code != "" {
		company, token, err := office.Orbit{URL: address, AccessClientID: id, AccessSecret: key}.Pair(ctx, code)
		if err != nil {
			return err
		}
		if err := errors.Join(s.secret("ORBIT_OFFICE_TOKEN", token), s.set("ORBIT_OFFICE_COMPANY", company)); err != nil {
			return err
		}
	}
	// Saved only now, when it got through. Without a code the hello after this tells.
	if have, _, _ := access(address); have == "" {
		if err := errors.Join(s.set(link.AccessID, id), s.secret(link.AccessSecret, key)); err != nil {
			return err
		}
	}
	return s.write()
}

// reach waits for the VPN, because that is something to do now and not a reason to stop.
func reach(ctx context.Context, route office.Route, address string, you asker) error {
	for try := 0; ; try++ {
		step := route.Step(ctx, address)
		if step == "ready" {
			return nil
		}
		if try == 0 {
			you.Say(map[string]string{"no_vpn": "  The office VPN is not connected. Connect it now, this goes on by itself.", "unreachable": "  The VPN is connected, but the server does not answer over it. Waiting for it."}[step])
		}
		if try == 100 {
			return errors.New("no way to the server over the office VPN")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(3 * time.Second):
		}
	}
}

// server asks for an address only when neither Orbit nor an earlier setup has one.
func server(name, link string, you asker) (string, error) {
	if link != "" {
		return link, nil
	}
	v, err := you.Ask("  Address of " + name + ", from your browser")
	if err == nil && !strings.HasPrefix(v, "http") {
		err = errors.New("the address must start with http:// or https://")
	}
	return v, err
}

func gitlab(ctx context.Context, s *saved, link string, route office.Route, you asker) error {
	you.Say("GitLab")
	if setting("GITLAB_URL") != "" {
		link = setting("GITLAB_URL")
	}
	link, err := server("GitLab", link, you)
	if err != nil {
		return err
	}
	g := office.GitLab{URL: origin(link), Client: route.Client()}
	if err := reach(ctx, route, g.URL, you); err != nil {
		return err
	}
	if g.Token, err = secret("GITLAB_TOKEN"); err != nil {
		return err
	}
	fresh := g.Token == ""
	for try := 0; ; try++ {
		if g.Token == "" {
			if try == 0 || !fresh {
				you.Say("  Make a token, the page opens with name and scope filled in: " + g.TokenPage())
				browse(g.TokenPage())
			}
			if g.Token, err = you.Hidden("  Paste the token (not shown)"); err != nil {
				return err
			}
			fresh = true
		}
		if more := g.Excess(ctx); len(more) > 0 {
			if fresh && try < 3 {
				you.Say("  Not saved: this token can do more than read (" + strings.Join(more, ", ") + "). Make one with only read_api.")
				g.Token = ""
				continue
			}
			if fresh {
				return errors.New("the token can do more than read")
			}
			you.Say("  The saved token can do more than read (" + strings.Join(more, ", ") + "). It works, but one with only read_api is safer.")
		}
		items, _, err := g.Read(ctx, false)
		if errors.Is(err, office.ErrAuth) && try < 3 {
			you.Say("  GitLab refused this token. It may have ended, or lack the scope read_api.")
			g.Token = ""
			continue
		}
		if err != nil {
			return err
		}
		if fresh {
			if err := s.secret("GITLAB_TOKEN", g.Token); err != nil {
				return err
			}
		}
		you.Say(fmt.Sprintf("  Works: %d items.", len(items)))
		return s.set("GITLAB_URL", link)
	}
}

func taiga(ctx context.Context, s *saved, link string, route office.Route, you asker) error {
	you.Say("Taiga")
	boards := setting("TAIGA_BOARDS")
	if boards != "" {
		link = boards
	}
	link, err := server("Taiga", link, you)
	if err != nil {
		return err
	}
	base, projects, err := office.Boards(link)
	if err != nil {
		// Not the address of a board: the server is enough, the boards are asked for below.
		base = strings.TrimRight(link, "/")
	}
	t := office.Taiga{URL: base, Username: setting("TAIGA_USERNAME"), Client: route.Client()}
	if err := reach(ctx, route, t.URL, you); err != nil {
		return err
	}
	if t.Password, err = secret("TAIGA_PASSWORD"); err != nil {
		return err
	}
	fresh := t.Username == "" || t.Password == ""
	var mine []office.Board
	for try := 0; ; try++ {
		if fresh {
			if try == 0 {
				you.Say("  Taiga has no read-only token, so this needs your sign-in. It stays on this computer.")
			}
			if t.Username, err = you.Ask("  Username or email"); err != nil {
				return err
			}
			if t.Password, err = you.Hidden("  Password (not shown)"); err != nil {
				return err
			}
			if t.Username == "" || t.Password == "" {
				return errors.New("both are needed")
			}
		}
		mine, err = t.Mine(ctx)
		// Two tries and no more: Taiga can lock the account.
		if errors.Is(err, office.ErrAuth) && try == 0 {
			you.Say("  Taiga refused this sign-in. One more try, so that the account is not locked.")
			fresh = true
			continue
		}
		if err != nil {
			return err
		}
		break
	}
	if fresh {
		if err := errors.Join(s.set("TAIGA_USERNAME", t.Username), s.secret("TAIGA_PASSWORD", t.Password)); err != nil {
			return err
		}
	}
	if boards == "" {
		if projects, err = choose(mine, projects, you); err != nil {
			return err
		}
		for i, p := range projects {
			if i > 0 {
				boards += ","
			}
			boards += t.URL + "/project/" + p
		}
		if err := s.set("TAIGA_BOARDS", boards); err != nil {
			return err
		}
	}
	t.Projects = projects
	items, _, err := t.Read(ctx, false)
	if err != nil {
		return err
	}
	you.Say(fmt.Sprintf("  Works: %d open items on %d boards.", len(items), len(projects)))
	return nil
}

// choose lists the boards of the owner. Enter takes the one from Orbit, or all of them.
func choose(mine []office.Board, given []string, you asker) ([]string, error) {
	if len(mine) == 0 {
		if len(given) == 0 {
			return nil, errors.New("you are not a member of any project there")
		}
		return given, nil
	}
	all := make([]string, len(mine))
	for i, b := range mine {
		all[i] = b.Slug
		you.Say(fmt.Sprintf("  %d. %s", i+1, b.Name))
	}
	if len(all) == 1 {
		return all, nil
	}
	enter, preset := "all", all
	if len(given) > 0 {
		enter, preset = given[0], given
	}
	for {
		line, err := you.Ask("  Which boards? Numbers with commas, or Enter for " + enter)
		if err != nil && !errors.Is(err, io.EOF) {
			return nil, err
		}
		if line == "" {
			return preset, nil
		}
		var out []string
		for _, f := range strings.FieldsFunc(line, func(r rune) bool { return r == ',' || r == ' ' }) {
			n, err := strconv.Atoi(f)
			if err != nil || n < 1 || n > len(all) {
				out = nil
				break
			}
			if !slices.Contains(out, all[n-1]) {
				out = append(out, all[n-1])
			}
		}
		if out != nil {
			return out, nil
		}
		you.Say(fmt.Sprintf("  Give numbers from 1 to %d.", len(all)))
	}
}

// keep puts this program where it stays: go run deletes what it built.
func keep() (string, error) {
	from, err := os.Executable()
	if err != nil {
		return "", err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	to := filepath.Join(home, ".local", "bin", "orbit-office")
	if from == to {
		return to, nil
	}
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		return "", err
	}
	in, err := os.Open(from)
	if err != nil {
		return "", err
	}
	defer in.Close()
	// Moved into place: the running one keeps its own file until it is started again.
	out, err := os.OpenFile(to+".new", os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return "", err
	}
	if _, err = io.Copy(out, in); err != nil {
		_ = out.Close()
		return "", err
	}
	if err := out.Close(); err != nil {
		return "", err
	}
	return to, os.Rename(to+".new", to)
}
