package link

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

var b64 = base64.RawURLEncoding

// Key reads this computer's private key, or makes one the first time. It never leaves here.
func Key(file string) (ed25519.PrivateKey, error) {
	b, err := os.ReadFile(file)
	if errors.Is(err, fs.ErrNotExist) {
		_, key, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			return nil, err
		}
		if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
			return nil, err
		}
		f, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err != nil {
			return nil, err
		}
		_, err = f.WriteString(b64.EncodeToString(key.Seed()) + "\n")
		return key, errors.Join(err, f.Close())
	}
	if err != nil {
		return nil, err
	}
	seed, err := b64.DecodeString(strings.TrimSpace(string(b)))
	if err != nil || len(seed) != ed25519.SeedSize {
		return nil, fmt.Errorf("%s is not a key", file)
	}
	return ed25519.NewKeyFromSeed(seed), nil
}

// Public is the text the owner enters in Orbit.
func Public(k ed25519.PrivateKey) string { return b64.EncodeToString(k.Public().(ed25519.PublicKey)) }

// Sign adds proof of the key to the request. It is bound to this Orbit and this moment.
func Sign(h http.Header, k ed25519.PrivateKey, origin string, now time.Time) {
	at := strconv.FormatInt(now.UnixMilli(), 10)
	h.Set("Orbit-Key", Public(k))
	h.Set("Orbit-Time", at)
	h.Set("Orbit-Signature", b64.EncodeToString(ed25519.Sign(k, []byte("orbit-link-1\n"+origin+"\n"+at))))
}
