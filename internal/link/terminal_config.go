package link

import (
	"errors"
	"fmt"
	"regexp"
	"time"
)

// Terminal is one host that Orbit may open a shell on, through ssh.
type Terminal struct {
	ID string `json:"id"`
	// Device is its name in Tailscale, so that Orbit shows the button with it.
	Device string `json:"device"`
	// SSH is a host as in ~/.ssh/config, or user@host.
	SSH string `json:"ssh"`
}

const (
	maxTerminals = 8
	maxSessions  = 2
	terminalIdle = 15 * time.Minute
)

var sshRe = regexp.MustCompile(`^([A-Za-z_][A-Za-z0-9._-]{0,31}@)?[A-Za-z0-9][A-Za-z0-9._-]{0,99}$`)

func checkTerminals(list []Terminal) error {
	if len(list) > maxTerminals {
		return fmt.Errorf("at most %d terminals", maxTerminals)
	}
	seen := map[string]bool{}
	for _, t := range list {
		if !nameRe.MatchString(t.ID) || seen[t.ID] {
			return fmt.Errorf("id %q must be unique, in lower case letters, digits and dashes", t.ID)
		}
		seen[t.ID] = true
		if !sshRe.MatchString(t.SSH) {
			return fmt.Errorf("%s: ssh is a host or user@host", t.ID)
		}
		if t.Device == "" || len(t.Device) > 100 || office.MatchString(t.Device+" "+t.SSH) {
			return errors.New(t.ID + ": name the device; office machines are not allowed")
		}
	}
	return nil
}

func checkProbes(list []Probe) error {
	if len(list) > maxProbes {
		return fmt.Errorf("at most %d probes", maxProbes)
	}
	for _, p := range list {
		if !sshRe.MatchString(p.SSH) {
			return fmt.Errorf("%q: ssh is a host or user@host", p.SSH)
		}
		if p.Device == "" || len(p.Device) > 100 || office.MatchString(p.Device+" "+p.SSH) {
			return errors.New(p.SSH + ": name the device; office machines are not allowed")
		}
	}
	return nil
}
