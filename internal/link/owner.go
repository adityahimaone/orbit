package link

// The owner's passkeys, kept on this computer. Whoever controls Orbit can not change this
// file: it is written by "orbit-link manage" here.

import (
	"bytes"
	"crypto"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/url"
	"os"
	"strings"
)

// Owner says who may change link.json from Orbit, and how far.
type Owner struct {
	// Origin is the address of Orbit. A passkey signature is only good for one address.
	Origin string    `json:"origin"`
	Keys   []Passkey `json:"keys"`
	// Direct applies every signed change at once. Without it, a change that lets Orbit do more
	// waits for "orbit-link approve" on this computer.
	Direct bool `json:"direct,omitempty"`
}

// Passkey is the public half of a passkey, as a JSON Web Key.
type Passkey struct {
	ID    string `json:"id"`
	Label string `json:"label,omitempty"`
	Kty   string `json:"kty"`
	X     string `json:"x,omitempty"`
	Y     string `json:"y,omitempty"`
	N     string `json:"n,omitempty"`
	E     string `json:"e,omitempty"`
}

const maxPasskeys = 20

// ParseCode reads what the Harness page of Orbit shows to paste after "orbit-link manage".
func ParseCode(code string) (Owner, error) {
	var o Owner
	b, err := b64.DecodeString(strings.TrimSpace(code))
	if err != nil || json.Unmarshal(b, &o) != nil {
		return o, errors.New("this is not a code from Orbit, copy it again")
	}
	o.Direct = false // decided here, not by the code
	return o, o.check()
}

func (o Owner) check() error {
	u, err := url.Parse(o.Origin)
	if err != nil || u.Hostname() == "" || o.Origin != u.Scheme+"://"+u.Host || (u.Scheme != "https" && u.Hostname() != "localhost") {
		return errors.New("the address of Orbit is not right")
	}
	if len(o.Keys) == 0 || len(o.Keys) > maxPasskeys {
		return errors.New("there is no passkey in it")
	}
	for _, k := range o.Keys {
		if _, err := k.public(); err != nil || k.ID == "" {
			return errors.New("a passkey in it can not be read")
		}
	}
	return nil
}

// ReadOwner reads the file. A missing one means that Orbit may not change link.json.
func ReadOwner(file string) (Owner, error) {
	var o Owner
	st, err := os.Stat(file)
	if err != nil {
		return o, err
	}
	if !windows && st.Mode().Perm()&0o022 != 0 {
		return o, fmt.Errorf("%s can be changed by other users: chmod go-w it", file)
	}
	b, err := os.ReadFile(file)
	if err != nil {
		return o, err
	}
	if err := json.Unmarshal(b, &o); err != nil {
		return Owner{}, fmt.Errorf("%s: %w", file, err)
	}
	if err := o.check(); err != nil {
		return Owner{}, fmt.Errorf("%s: %w", file, err)
	}
	return o, nil
}

func (k Passkey) public() (crypto.PublicKey, error) {
	bad := errors.New("unknown kind of passkey")
	part := func(s string) []byte { b, _ := b64.DecodeString(s); return b }
	switch k.Kty {
	case "EC":
		x, y := part(k.X), part(k.Y)
		if len(x) != 32 || len(y) != 32 {
			return nil, bad
		}
		return ecdsa.ParseUncompressedPublicKey(elliptic.P256(), append(append([]byte{4}, x...), y...))
	case "OKP":
		if x := part(k.X); len(x) == ed25519.PublicKeySize {
			return ed25519.PublicKey(x), nil
		}
	case "RSA":
		n, e := new(big.Int).SetBytes(part(k.N)), new(big.Int).SetBytes(part(k.E))
		if n.BitLen() >= 2048 && n.BitLen() <= 8192 && e.IsInt64() && e.Int64() > 2 && e.Int64() < 1<<31 {
			return &rsa.PublicKey{N: n, E: int(e.Int64())}, nil
		}
	}
	return nil, bad
}

// Assertion is what a browser returns when the owner confirms with a passkey.
type Assertion struct {
	ID                string `json:"id"`
	ClientDataJSON    string `json:"client"`
	AuthenticatorData string `json:"data"`
	Signature         string `json:"signature"`
}

var errProof = &Error{Code: "config_proof", Message: "the passkey is not one that this computer knows, or it signed something else"}

// verify checks a WebAuthn signature over the challenge: made by a known passkey, for this
// Orbit, with the owner present and recognised.
func (o Owner) verify(challenge []byte, a Assertion) error {
	i := -1
	for n, k := range o.Keys {
		if k.ID == a.ID {
			i = n
		}
	}
	client, err1 := b64.DecodeString(a.ClientDataJSON)
	data, err2 := b64.DecodeString(a.AuthenticatorData)
	sig, err3 := b64.DecodeString(a.Signature)
	if i < 0 || errors.Join(err1, err2, err3) != nil {
		return errProof
	}
	var c struct {
		Type        string `json:"type"`
		Challenge   string `json:"challenge"`
		Origin      string `json:"origin"`
		CrossOrigin bool   `json:"crossOrigin"`
	}
	if json.Unmarshal(client, &c) != nil || c.Type != "webauthn.get" || c.Origin != o.Origin || c.CrossOrigin ||
		c.Challenge != base64.RawURLEncoding.EncodeToString(challenge) {
		return errProof
	}
	u, _ := url.Parse(o.Origin)
	site := sha256.Sum256([]byte(u.Hostname()))
	const present, verified = 1, 4
	if len(data) < 37 || !bytes.Equal(data[:32], site[:]) || data[32]&present == 0 || data[32]&verified == 0 {
		return errProof
	}
	key, err := o.Keys[i].public()
	if err != nil {
		return errProof
	}
	hash := sha256.Sum256(client)
	signed := append(bytes.Clone(data), hash[:]...)
	digest := sha256.Sum256(signed)
	good := false
	switch k := key.(type) {
	case *ecdsa.PublicKey:
		good = ecdsa.VerifyASN1(k, digest[:], sig)
	case ed25519.PublicKey:
		good = ed25519.Verify(k, signed, sig)
	case *rsa.PublicKey:
		good = rsa.VerifyPKCS1v15(k, crypto.SHA256, digest[:], sig) == nil
	}
	if !good {
		return errProof
	}
	return nil
}
