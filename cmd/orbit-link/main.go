// Command orbit-link shares MCP servers of this computer with Orbit. It opens one outgoing
// connection and listens on nothing.
//
//	orbit-link          keep the connection open
//	orbit-link key      print the public key to enter in Orbit; makes the key the first time
//	orbit-link check    start every server in link.json and show which tools would be shared
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/adityahimaone/orbit/internal/link"
)

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func main() {
	if err := run(); err != nil {
		slog.Error(err.Error())
		os.Exit(1)
	}
}

func run() error {
	command := ""
	if len(os.Args) > 1 {
		command = os.Args[1]
	}
	if command == "key" || command == "" {
		// Systemd sets STATE_DIRECTORY; the installer uses the same folder.
		key, err := link.Key(env("ORBIT_LINK_KEY", filepath.Join(env("STATE_DIRECTORY", "/var/lib/orbit-link"), "key")))
		if err != nil {
			return err
		}
		if command == "key" {
			fmt.Println(link.Public(key))
			return nil
		}
		return serve(key)
	}
	if command == "check" {
		return check()
	}
	return fmt.Errorf("unknown command %q: use key, check or nothing", command)
}

func servers() ([]link.Server, error) {
	return link.Load(env("ORBIT_LINK_CONFIG", "/etc/orbit/link.json"))
}

func serve(key []byte) error {
	list, err := servers()
	if err != nil {
		return err
	}
	c := link.Client{URL: os.Getenv("ORBIT_URL"), AccessClientID: os.Getenv("CF_ACCESS_CLIENT_ID"), AccessSecret: os.Getenv("CF_ACCESS_CLIENT_SECRET"), Key: key, Pool: link.NewPool(list, nil)}
	u, err := url.Parse(c.URL)
	if err != nil || u.Hostname() == "" {
		return fmt.Errorf("ORBIT_URL is not a URL")
	}
	ip := net.ParseIP(u.Hostname())
	local := u.Hostname() == "localhost" || (ip != nil && ip.IsLoopback())
	if u.Scheme != "https" && !(u.Scheme == "http" && local) {
		return fmt.Errorf("ORBIT_URL must be https")
	}
	if !local && (c.AccessClientID == "" || c.AccessSecret == "") {
		return fmt.Errorf("set CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET")
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	c.Run(ctx)
	return nil
}

// check runs on this computer only and sends nothing to Orbit.
func check() error {
	list, err := servers()
	if err != nil {
		return err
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
