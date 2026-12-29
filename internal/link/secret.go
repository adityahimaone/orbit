package link

import (
	"encoding/base64"
	"errors"
	"os"
	"strings"
	"sync"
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

// stored has the variables that got their value from the store.
var stored sync.Map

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
		// A value from the store is read again, because it can have been corrected since.
		if _, ours := stored.Load(n); seen[n] || (os.Getenv(n) != "" && !ours) {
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
		stored.Store(n, true)
	}
	return missing, os.Setenv(OrbitURL, Address(os.Getenv(OrbitURL)))
}

// Address takes the address of Orbit the way people type it, without https:// in front.
func Address(v string) string {
	v = strings.TrimSpace(v)
	if v == "" || strings.Contains(v, "://") {
		return v
	}
	return "https://" + v
}

// SecretNames are the variables that hold the secrets of shared servers.
func SecretNames(servers []Server) []string {
	var out []string
	for _, s := range servers {
		out = append(out, s.Secrets...)
		if s.Bearer != "" {
			out = append(out, s.Bearer)
		}
	}
	return out
}

const wrapped = "base64:"

// wrap keeps a value in plain ASCII. The Mac's security command prints any other value in
// hexadecimal without saying so.
func wrap(v string) string {
	for _, c := range []byte(v) {
		if c < ' ' || c > '~' {
			return wrapped + base64.StdEncoding.EncodeToString([]byte(v))
		}
	}
	if strings.HasPrefix(v, wrapped) {
		return wrapped + base64.StdEncoding.EncodeToString([]byte(v))
	}
	return v
}

func unwrap(v string) (string, error) {
	code, ok := strings.CutPrefix(v, wrapped)
	if !ok {
		return v, nil
	}
	b, err := base64.StdEncoding.DecodeString(code)
	if err != nil {
		return "", errors.New("a saved secret can not be read, save it again")
	}
	return string(b), nil
}

// ValidName says whether a secret can have this name.
func ValidName(n string) bool { return envRe.MatchString(n) }
