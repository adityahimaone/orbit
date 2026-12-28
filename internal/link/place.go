package link

import (
	"os"
	"path/filepath"
	"runtime"
)

// Places are the files of this program. A server keeps them in system folders, a laptop in
// the folders of its user.
// Owner holds the passkeys that may change Config from Orbit. Desk is the socket where the
// desktop app of the same user asks, or "" on a server.
type Places struct{ Key, Config, Log, Owner, Desk string }

const systemConfig = "/etc/orbit/link.json"

// Desktop says whether this is a personal computer, where the program runs as its user.
const Desktop = runtime.GOOS == "darwin" || runtime.GOOS == "windows"

func Where() (Places, error) {
	p := Places{Key: "/var/lib/orbit-link/key", Config: systemConfig, Owner: "/etc/orbit/owner.json"}
	if dir := os.Getenv("STATE_DIRECTORY"); dir != "" { // set by systemd
		p.Key = filepath.Join(dir, "key")
	}
	// A service can not write in /etc, so a file that Orbit may change lies next to the key.
	if own := filepath.Join(filepath.Dir(p.Key), "link.json"); !Desktop {
		if _, err := os.Stat(own); err == nil {
			p.Config = own
		}
	}
	if Desktop {
		dir, err := os.UserConfigDir()
		if err != nil {
			return p, err
		}
		dir = filepath.Join(dir, "orbit-link")
		p = Places{Key: filepath.Join(dir, "key"), Config: filepath.Join(dir, "link.json"), Log: filepath.Join(dir, "link.log"), Owner: filepath.Join(dir, "owner.json"), Desk: filepath.Join(dir, "desk.sock")}
	}
	if v := os.Getenv("ORBIT_LINK_KEY"); v != "" {
		p.Key = v
	}
	if v := os.Getenv("ORBIT_LINK_CONFIG"); v != "" {
		p.Config = v
	}
	if v := os.Getenv("ORBIT_LINK_OWNER"); v != "" {
		p.Owner = v
	}
	if v := os.Getenv("ORBIT_LINK_DESK"); v != "" {
		p.Desk = v
	}
	return p, nil
}
