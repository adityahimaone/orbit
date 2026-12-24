package link

import (
	"os"
	"path/filepath"
	"runtime"
)

// Places are the files of this program. A server keeps them in system folders, a laptop in
// the folders of its user.
type Places struct{ Key, Config, Log string }

// Desktop says whether this is a personal computer, where the program runs as its user.
const Desktop = runtime.GOOS == "darwin" || runtime.GOOS == "windows"

func Where() (Places, error) {
	p := Places{Key: "/var/lib/orbit-link/key", Config: "/etc/orbit/link.json"}
	if dir := os.Getenv("STATE_DIRECTORY"); dir != "" { // set by systemd
		p.Key = filepath.Join(dir, "key")
	}
	if Desktop {
		dir, err := os.UserConfigDir()
		if err != nil {
			return p, err
		}
		dir = filepath.Join(dir, "orbit-link")
		p = Places{Key: filepath.Join(dir, "key"), Config: filepath.Join(dir, "link.json"), Log: filepath.Join(dir, "link.log")}
	}
	if v := os.Getenv("ORBIT_LINK_KEY"); v != "" {
		p.Key = v
	}
	if v := os.Getenv("ORBIT_LINK_CONFIG"); v != "" {
		p.Config = v
	}
	return p, nil
}
