// Command orbit-link shares MCP servers of this computer with Orbit. It opens one outgoing
// connection and listens on no port; on a Mac or a Windows PC the desktop app of the same user
// can ask it over a local socket. Run "orbit-link help" for its commands.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/adityahimaone/orbit/internal/link"
)

const help = `orbit-link             keep the connection to Orbit open
orbit-link key         print the public key to enter in Orbit; makes the key the first time
orbit-link check       start every server in link.json and show which tools would be shared
orbit-link scan        run the checks of the "scan" part once and print what they found
orbit-link manage      show whether Orbit may change link.json
orbit-link manage CODE let it, with the code from Orbit > Harness. Each change needs your passkey,
                       and one that lets Orbit do more also waits for "approve" here
    --direct           apply every change right after the passkey, without "approve"
orbit-link manage off  only change link.json on this computer again
orbit-link approve     show the change that waits here, and apply it after a yes
orbit-link undo        put the previous link.json back
orbit-link import      show the MCP servers that other agents on this computer use
orbit-link import FILE the same for one settings file
    --write            add the ones that run here to link.json
orbit-link skills      show how the skills in Orbit differ from those of the agents here
orbit-link skills DIR  the same for the skills folder of another agent
    --write            copy them; your own skills and local edits stay
orbit-link skills send list the skills on this computer that did not come from Orbit
orbit-link skills send NAME...  show which files of these would be sent
    --from OWNER/REPO  all that npx skills got from this repository
    --npx              all that npx skills got from GitHub
    --force            also large ones, such as a skill that is a whole repository
    --write            send them; they wait in Orbit until you have read them
orbit-link skills update [NAME...]  compare the skills that Orbit has with this computer
    --write            run npx skills update -g, then send what changed for your review
    --no-npx           only send, do not run npx
orbit-link vault       count reused, weak and old passwords in Bitwarden and send the numbers
    --list             also show here which logins they are
    --leaks            also ask Have I Been Pwned, with 5 characters of a hash per password
    --no-send          only show the numbers
orbit-link usage       show what the coding assistants here used in the last 90 days
    --send             send these numbers to Orbit once
orbit-link usage on    send them every 30 minutes while orbit-link runs
    --t3 COMMAND...    how to run T3 Code's command, when "t3" is not on your PATH
orbit-link usage off   stop sending them

orbit-link tools WORDS    find tools of the hub
orbit-link describe TOOL  show what a tool does and its input
orbit-link call TOOL JSON run a tool; - reads the input from stdin
orbit-link resume ID      run a call after you approved it in Orbit
    --app NAME            with any of these four: as an app connected in Orbit > MCP hub >
                          Agents > Connect app. It needs no token and works over SSH.

On a Mac or a Windows PC also:
orbit-link setup       enter the address of Orbit and the Access service token, make the key
orbit-link set NAME    save a secret for a server in the Keychain, or encrypted on Windows
orbit-link sign-in NAME  sign in to a server that asks for it in the browser, such as T3 Code
orbit-link install     start now and at every login
orbit-link uninstall   stop, and do not start again
`

var errServer = errors.New("this command is for a Mac or a Windows PC. On a server systemd does this, see docs/DEPLOY.md")

func main() {
	if err := run(os.Args[1:]); err != nil {
		slog.Error(err.Error())
		os.Exit(1)
	}
}

func run(args []string) error {
	p, err := link.Where()
	if err != nil {
		return err
	}
	command := ""
	if len(args) > 0 {
		command = args[0]
	}
	switch command {
	case "":
		return serve(p)
	// Claude Code starts this during a run, to ask the owner about a tool.
	case "approve-prompt":
		return link.ApprovePrompt(context.Background(), os.Stdin, os.Stdout)
	// And this in a terminal of Herdr, for the same.
	case "permission-hook":
		return link.PermissionHook(context.Background(), os.Stdin, os.Stdout)
	case "key":
		return printKey(p)
	case "check":
		return check(p)
	case "import":
		return importServers(p, args[1:])
	case "manage":
		return manage(p, args[1:])
	case "approve":
		return approve(p)
	case "undo":
		return undo(p)
	case "scan":
		return scanOnce(p)
	case "vault":
		return checkVault(p, args[1:])
	case "usage":
		return assistantUsage(p, args[1:])
	case "tools", "describe", "call", "resume":
		return useHub(p, command, args[1:])
	case "skills":
		return syncSkills(p, args[1:])
	// The desktop app asks this way, see desk.go.
	case "desk":
		return deskOnce(p, os.Stdin, os.Stdout)
	case "setup":
		return setup(p)
	case "set":
		if len(args) != 2 || !link.ValidName(args[1]) {
			return errors.New("name one variable, for example: orbit-link set NOTES_TOKEN")
		}
		return ask(link.Store(p), args[1], args[1], true)
	case "sign-in":
		return signIn(p, args[1:])
	case "install", "uninstall", "start":
		return login(p, command)
	case "help", "-h", "--help":
		fmt.Print(help)
		return nil
	}
	return fmt.Errorf("unknown command %q, see orbit-link help", command)
}

func printKey(p link.Places) error {
	key, err := link.Key(p.Key)
	if err != nil {
		return err
	}
	fmt.Println(link.Public(key))
	return nil
}

func login(p link.Places, command string) error {
	bin, err := os.Executable()
	if err != nil {
		return err
	}
	if bin, err = filepath.EvalSymlinks(bin); err != nil {
		return err
	}
	switch command {
	case "start":
		return background(bin, p)
	case "uninstall":
		return uninstall(p)
	}
	// Errors at login end in a log that nobody reads, so they are shown now.
	list, err := link.Load(p.Config)
	if err != nil {
		return err
	}
	missing, err := link.LoadSecrets(link.Store(p), list)
	if err != nil {
		return err
	}
	if len(missing) > 0 {
		return fmt.Errorf("no value yet for %s: use orbit-link set NAME", strings.Join(missing, ", "))
	}
	if err := install(bin, p); err != nil {
		return err
	}
	fmt.Printf("Running, and it starts at every login. Keep the program at %s. Log: %s\n", bin, p.Log)
	return nil
}

var input = bufio.NewReader(os.Stdin)

// ask reads one value and saves it. Nothing is saved for an empty line.
func ask(store link.Secrets, name, question string, hidden bool) error {
	fmt.Printf("%s: ", question)
	read := func() (string, error) { return input.ReadString('\n') }
	line, err := "", error(nil)
	if hidden {
		line, err = quiet(read)
	} else {
		line, err = read()
	}
	line = strings.TrimSpace(line)
	if line == "" {
		return errors.Join(err, fmt.Errorf("no value for %s, nothing saved", name))
	}
	return store.Set(name, line)
}

func setup(p link.Places) error {
	if !link.Desktop {
		return errServer
	}
	store := link.Store(p)
	for _, q := range []struct {
		name, question string
		hidden         bool
	}{
		{link.OrbitURL, "Address of Orbit, for example https://orbit.example.com", false},
		{link.AccessID, "Cloudflare Access client ID, the service token of /api/agent", false},
		{link.AccessSecret, "Cloudflare Access client secret, not shown", true},
	} {
		if _, ok, err := store.Get(q.name); err != nil {
			return err
		} else if ok {
			fmt.Printf("%s is already set. Change it with: orbit-link set %s\n", q.name, q.name)
			continue
		}
		if err := ask(store, q.name, q.question, q.hidden); err != nil {
			return err
		}
	}
	if _, err := os.Stat(p.Config); errors.Is(err, fs.ErrNotExist) {
		if _, err := link.Import(p, store, nil); err != nil {
			return err
		}
	}
	fmt.Printf("\nServers to share go in %s, or use: orbit-link import --write\n", p.Config)
	fmt.Println("Public key of this computer, for MCP hub > Computers > Add a computer:")
	return printKey(p)
}

func importServers(p link.Places, args []string) error {
	write := false
	files := []string{}
	for _, a := range args {
		if a == "--write" {
			write = true
		} else if strings.HasPrefix(a, "-") {
			return fmt.Errorf("unknown option %s", a)
		} else {
			files = append(files, a)
		}
	}
	named := len(files) > 0
	if !named {
		files = link.AgentFiles()
	}
	var all []link.Found
	for _, f := range files {
		found, err := link.Look(f)
		if errors.Is(err, fs.ErrNotExist) && !named {
			continue
		}
		if err != nil {
			fmt.Printf("%s: %v\n", f, err)
			continue
		}
		all = append(all, found...)
	}
	if len(all) == 0 {
		fmt.Println("No MCP servers found. Name a settings file to look in another place.")
		return nil
	}
	did := map[string]string{}
	if write {
		var err error
		if did, err = link.Import(p, link.Store(p), all); err != nil {
			return err
		}
	}
	for _, f := range all {
		// Never the command itself: its arguments may hold a key.
		state := ""
		switch {
		case f.Problem != "":
			state = "not possible: " + f.Problem
		case f.Remote != "" && len(f.Keys) > 0:
			state = "add in Orbit: " + f.Remote + ", key in " + strings.Join(f.Keys, ", ")
		case f.Remote != "":
			state = "add in Orbit: " + f.Remote
		case did[f.Name] != "":
			state = did[f.Name]
		default:
			state = "can be shared from here"
			if len(f.Server.Secrets) > 0 {
				state += ", with " + strings.Join(f.Server.Secrets, ", ")
			}
		}
		fmt.Printf("%-24s %s\n%-24s   %s\n", f.Name, state, "", f.From)
	}
	if write {
		fmt.Printf("\nSaved %s. Limit \"tools\" there to what Orbit may see, then run: orbit-link check\n", p.Config)
	} else {
		fmt.Println("\nNothing changed. To share the ones that run here: orbit-link import --write")
	}
	return nil
}

// warned keeps the same line from filling the log while it waits for a value.
var warned string

// servers reads link.json and puts the secrets it names in place.
func servers(p link.Places) ([]link.Server, error) {
	list, err := link.Load(p.Config)
	if err != nil {
		return nil, err
	}
	missing, err := link.LoadSecrets(link.Store(p), list)
	if names := strings.Join(missing, ", "); names != warned {
		if warned = names; names != "" {
			slog.Warn("these variables have no value", "names", names)
		}
	}
	return list, err
}

// serve keeps the connection open, and starts again with the new link.json when that changes.
func serve(p link.Places) error {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	// A secret stays in this program's variables after its server is gone, so it stays on the
	// list of what other programs must not see.
	var secrets []string
	// Kept over a new start, so that whoever is editing in Orbit can go on.
	var editor *link.Editor
	var from link.Places
	go keepSendingUsage(ctx, p)
	var desk *link.Desk
	if p.Desk != "" {
		// Kept over a new start too: the app must hear that Orbit Link is paused.
		var err error
		if desk, err = link.OpenDesk(p.Desk); err != nil {
			slog.Warn("the desktop app can not ask here", "error", err)
		} else {
			defer desk.Close()
		}
	}
	said := ""
	for ctx.Err() == nil {
		if !desk.Wait(ctx) {
			return nil
		}
		if said == "" {
			slog.Info("reading " + p.Config)
		}
		stamp := link.Stamp(p)
		c, end, err := client(p, &secrets)
		if err != nil {
			// The app shows why. Without it, launchd or systemd tries again.
			if desk == nil {
				return err
			}
			if s := err.Error(); s != said {
				slog.Error("can not start", "error", err)
				said = s
			}
			if !desk.Broken(ctx, p, err) {
				return nil
			}
			if now, err := link.Where(); err == nil {
				p = now
			}
			continue
		}
		said = ""
		if editor == nil || from != p {
			editor, from = c.Edit, p
		}
		c.Edit = editor
		work, again := context.WithCancel(ctx)
		desk.Use(c, p, again)
		go func() {
			if link.Changed(work, p, stamp, c.Idle) {
				slog.Info("link.json changed, starting again with it")
				again()
			}
		}()
		c.Run(work)
		again()
		end()
		// "manage" can have moved the file.
		if now, err := link.Where(); err == nil {
			p = now
		}
	}
	return nil
}

// because gives an error the code by which the desktop app knows it.
func because(code string, err error) error {
	return &link.Error{Code: code, Message: err.Error()}
}

// client reads the files. end stops what it started.
func client(p link.Places, secrets *[]string) (c *link.Client, end func(), err error) {
	key, err := link.Key(p.Key)
	if err != nil {
		return nil, nil, err
	}
	file, err := link.Read(p.Config)
	if err != nil {
		return nil, nil, because("bad_config", err)
	}
	list, err := servers(p)
	if err != nil {
		return nil, nil, because("no_store", err)
	}
	c = &link.Client{URL: os.Getenv(link.OrbitURL), AccessClientID: os.Getenv(link.AccessID), AccessSecret: os.Getenv(link.AccessSecret), Key: key, Pool: link.NewPool(list, nil)}
	if c.URL == "" {
		return nil, nil, because("missing_value", errors.New("set ORBIT_URL"))
	}
	u, err := url.Parse(c.URL)
	if err != nil || u.Hostname() == "" {
		return nil, nil, because("bad_address", errors.New("ORBIT_URL is not a URL"))
	}
	ip := net.ParseIP(u.Hostname())
	local := u.Hostname() == "localhost" || (ip != nil && ip.IsLoopback())
	if u.Scheme != "https" && !(u.Scheme == "http" && local) {
		return nil, nil, because("bad_address", errors.New("ORBIT_URL must be https"))
	}
	if !local && (c.AccessClientID == "" || c.AccessSecret == "") {
		return nil, nil, because("missing_value", errors.New("set CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET"))
	}
	c.Edit = link.NewEditor(p, c.URL, link.Public(key))
	for _, n := range link.SecretNames(list) {
		if !slices.Contains(*secrets, n) {
			*secrets = append(*secrets, n)
		}
	}
	hide := slices.Clone(*secrets)
	if len(file.Power) > 0 {
		c.Power = link.NewPlugs(file.Power, hide)
	}
	if file.Metrics == nil || *file.Metrics {
		c.Metrics = link.NewMetrics(file.Probes, hide)
	}
	if len(file.Terminals) > 0 {
		c.Shells = link.NewShells(file.Terminals, hide)
	}
	if file.Scan != nil {
		if n := file.Scan.Token; n != "" {
			// The token is for reading repositories here; no other program gets to see it.
			if os.Getenv(n) == "" {
				if v, ok, _ := link.Store(p).Get(n); ok {
					_ = os.Setenv(n, v)
				}
			}
			hide = append(hide, n)
			if !slices.Contains(*secrets, n) {
				*secrets = append(*secrets, n)
			}
		}
		c.Scan = link.NewScanner(*file.Scan, filepath.Join(filepath.Dir(p.Key), "scan.json"), hide)
	}
	c.Clipboard = file.Clipboard
	if file.Runs != nil {
		// The output of runs that Orbit has not confirmed is kept next to the key.
		if c.Runs, err = link.NewRunner(*file.Runs, filepath.Join(filepath.Dir(p.Key), "runs"), hide); err != nil {
			return nil, nil, err
		}
		c.Runs.Origin = u.Scheme + "://" + u.Host
	}
	return c, func() {
		if c.Runs != nil {
			c.Runs.Close()
		}
		if c.Power != nil {
			c.Power.Wait()
		}
	}, nil
}

// check runs on this computer only and sends nothing to Orbit.
func check(p link.Places) error {
	list, err := servers(p)
	if err != nil {
		return err
	}
	file, err := link.Read(p.Config)
	if err != nil {
		return err
	}
	for _, p := range file.Probes {
		fmt.Printf("probe %s through ssh %s\n", p.Device, p.SSH)
	}
	for _, t := range file.Terminals {
		fmt.Printf("terminal %s: %s through ssh %s\n", t.ID, t.Device, t.SSH)
	}
	for _, t := range file.Power {
		fmt.Printf("power %s: %s\n", t.ID, t.Device)
	}
	if file.Runs != nil {
		for _, w := range file.Runs.Workspaces {
			fmt.Printf("runs %s: %s, permission %s\n", w.ID, w.Path, w.Permission)
			for _, h := range w.Harness {
				if bin := link.HarnessPath(h); bin != "" {
					fmt.Printf("  %-10s  %s\n", h, bin)
				} else {
					fmt.Printf("  %-10s  not found\n", h)
				}
			}
		}
	}
	failed := false
	for _, s := range list {
		// Here the owner is watching, so what the server prints is shown.
		all := s
		all.Tools = []string{"*"}
		pool := link.NewPool([]link.Server{all}, os.Stderr)
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		b, err := pool.Do(ctx, all.Name, all.Hash(), "tools/list", nil)
		cancel()
		pool.Close()
		if err != nil {
			failed = true
			fmt.Printf("%s (%s): failed, %v\n", s.Name, s.Kind(), err)
			continue
		}
		var l struct {
			Tools []struct {
				Name string `json:"name"`
			} `json:"tools"`
		}
		if err := json.Unmarshal(b, &l); err != nil {
			return err
		}
		fmt.Printf("%s (%s):\n", s.Name, s.Kind())
		for _, t := range l.Tools {
			state := "stays here"
			if s.Shares(t.Name) {
				state = "shared"
			}
			fmt.Printf("  %-10s  %s\n", state, t.Name)
		}
	}
	if failed {
		return fmt.Errorf("some servers did not answer")
	}
	return nil
}
