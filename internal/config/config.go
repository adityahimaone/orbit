// Package config reads Orbit's settings from the environment.
package config

import (
	"fmt"
	"net"
	"net/url"
	"os"
	"strings"
)

type Config struct {
	Addr, DBPath, Origin, RPID          string
	AccessTeamDomain, AccessAud         string
	PinPepper, TailmonURL, TailmonToken string
	TailscaleBin                        string
	CFToken, CFAccountID, GitHubToken   string
	ExtraHosts                          []string
	// Dev skips Cloudflare Access validation. Only valid on loopback + localhost.
	Dev, Demo bool
}

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func Load() (Config, error) {
	c := Config{
		Addr:             env("ORBIT_ADDR", "127.0.0.1:8790"),
		DBPath:           env("ORBIT_DB", "orbit.db"),
		Origin:           env("ORBIT_ORIGIN", "http://localhost:8790"),
		AccessTeamDomain: strings.TrimSuffix(env("ORBIT_ACCESS_TEAM_DOMAIN", ""), "/"),
		AccessAud:        env("ORBIT_ACCESS_AUD", ""),
		PinPepper:        env("ORBIT_PIN_PEPPER", ""),
		TailmonURL:       env("ORBIT_TAILMON_URL", ""),
		TailmonToken:     env("ORBIT_TAILMON_TOKEN", ""),
		TailscaleBin:     env("ORBIT_TAILSCALE_BIN", "tailscale"),
		CFToken:          env("ORBIT_CF_TOKEN", ""),
		CFAccountID:      env("ORBIT_CF_ACCOUNT_ID", ""),
		GitHubToken:      env("ORBIT_GITHUB_TOKEN", ""),
		ExtraHosts:       strings.FieldsFunc(env("ORBIT_EXTRA_HOSTS", ""), func(r rune) bool { return r == ',' || r == ' ' }),
		Dev:              env("ORBIT_DEV", "") == "1",
		Demo:             env("ORBIT_DEMO", "") == "1",
	}
	return c, c.validate()
}

func (c *Config) validate() error {
	u, err := url.Parse(c.Origin)
	if err != nil || u.Hostname() == "" {
		return fmt.Errorf("ORBIT_ORIGIN is not a URL: %q", c.Origin)
	}
	c.RPID = u.Hostname()
	if c.Dev {
		host, _, err := net.SplitHostPort(c.Addr)
		if err != nil || !loopback(host) || c.RPID != "localhost" {
			return fmt.Errorf("ORBIT_DEV=1 needs a loopback ORBIT_ADDR and a localhost ORBIT_ORIGIN")
		}
	} else {
		if u.Scheme != "https" {
			return fmt.Errorf("ORBIT_ORIGIN must be https outside dev mode")
		}
		if !strings.HasPrefix(c.AccessTeamDomain, "https://") || c.AccessAud == "" {
			return fmt.Errorf("set ORBIT_ACCESS_TEAM_DOMAIN and ORBIT_ACCESS_AUD")
		}
	}
	if len(c.PinPepper) < 32 {
		return fmt.Errorf("ORBIT_PIN_PEPPER must be at least 32 characters")
	}
	return nil
}

func loopback(host string) bool {
	ip := net.ParseIP(host)
	return host == "localhost" || (ip != nil && ip.IsLoopback())
}
