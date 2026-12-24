package link

import (
	"errors"
	"os"
)

// Settings of this program that are kept with the secrets.
const (
	OrbitURL     = "ORBIT_URL"
	AccessID     = "CF_ACCESS_CLIENT_ID"
	AccessSecret = "CF_ACCESS_CLIENT_SECRET"
)

var errNoStore = errors.New("this system has no store for secrets: put them in link.env")

// Secrets reads and saves values by name. The Mac keeps them in the Keychain and Windows in a
// file that only this user can decrypt. On a server they are variables from link.env.
type Secrets interface {
	Get(name string) (value string, found bool, err error)
	Set(name, value string) error
}

// LoadSecrets puts what the servers and the connection need into this program's variables,
// where a variable that is already set wins. It returns the names that have no value.
func LoadSecrets(store Secrets, servers []Server) (missing []string, err error) {
	names := []string{OrbitURL, AccessID, AccessSecret}
	for _, s := range servers {
		names = append(names, s.Secrets...)
		if s.Bearer != "" {
			names = append(names, s.Bearer)
		}
	}
	seen := map[string]bool{}
	for _, n := range names {
		if seen[n] || os.Getenv(n) != "" {
			continue
		}
		seen[n] = true
		v, ok, err := store.Get(n)
		if err != nil {
			return nil, err
		}
		if !ok {
			missing = append(missing, n)
			continue
		}
		if err := os.Setenv(n, v); err != nil {
			return nil, err
		}
	}
	return missing, nil
}

// ValidName says whether a secret can have this name.
func ValidName(n string) bool { return envRe.MatchString(n) }
