package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"math/big"
	"strings"
	"time"

	"github.com/adityahimaone/orbit/internal/link"
)

// A computer that is connected hands its address and Access token to a new one of the same owner.
// They travel as a file that is locked with a code. The code is shown on the one computer and typed
// on the other, so it does two things: whoever gets the file can not read it, and a file from
// someone else can not connect this computer to another Orbit.

const (
	// Without letters and digits that look alike. 12 of them are 59 bits.
	codeLetters = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
	codeLength  = 12
	codeRounds  = 600_000
	codeLasts   = 15 * time.Minute
	codeSkew    = 5 * time.Minute // between the clocks of the two
)

type handover struct {
	V    int    `json:"orbit_setup"`
	Salt []byte `json:"salt"`
	Data []byte `json:"data"`
}

type handedOver struct {
	deskArgs
	At int64 `json:"at"`
}

// lock makes the cipher of a code. The salt is new each time, so the nonce may stay the same.
func lock(code string, salt []byte) (cipher.AEAD, []byte, error) {
	key, err := pbkdf2.Key(sha256.New, code, salt, codeRounds, 32)
	if err != nil {
		return nil, nil, err
	}
	b, err := aes.NewCipher(key)
	if err != nil {
		return nil, nil, err
	}
	a, err := cipher.NewGCM(b)
	if err != nil {
		return nil, nil, err
	}
	return a, make([]byte, a.NonceSize()), nil
}

func pack(store link.Secrets, now time.Time) (any, error) {
	v := handedOver{At: now.Unix()}
	for name, to := range map[string]*string{link.OrbitURL: &v.URL, link.AccessID: &v.ID, link.AccessSecret: &v.Secret} {
		s, ok, err := store.Get(name)
		if err != nil {
			return nil, code("no_store")
		}
		if !ok || s == "" {
			return nil, code("missing_value")
		}
		*to = s
	}
	letters := make([]byte, codeLength)
	for i := range letters {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(codeLetters))))
		if err != nil {
			return nil, err
		}
		letters[i] = codeLetters[n.Int64()]
	}
	h := handover{V: 1, Salt: make([]byte, 16)}
	if _, err := rand.Read(h.Salt); err != nil {
		return nil, err
	}
	a, nonce, err := lock(string(letters), h.Salt)
	if err != nil {
		return nil, err
	}
	plain, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	h.Data = a.Seal(nil, nonce, plain, nil)
	file, err := json.Marshal(h)
	if err != nil {
		return nil, err
	}
	shown := string(letters[:4]) + "-" + string(letters[4:8]) + "-" + string(letters[8:])
	return map[string]any{"code": shown, "file": string(file)}, nil
}

func unpack(file, typed string, now time.Time) (deskArgs, error) {
	var h handover
	if json.Unmarshal([]byte(file), &h) != nil || h.V != 1 || len(h.Salt) != 16 {
		return deskArgs{}, code("bad_setup_file")
	}
	letters := strings.Map(func(r rune) rune {
		if strings.ContainsRune(codeLetters, r) {
			return r
		}
		return -1
	}, strings.ToUpper(typed))
	if len(letters) != codeLength {
		return deskArgs{}, code("wrong_code")
	}
	a, nonce, err := lock(letters, h.Salt)
	if err != nil {
		return deskArgs{}, err
	}
	plain, err := a.Open(nil, nonce, h.Data, nil)
	if err != nil {
		return deskArgs{}, code("wrong_code")
	}
	var v handedOver
	if json.Unmarshal(plain, &v) != nil {
		return deskArgs{}, code("bad_setup_file")
	}
	if age := now.Sub(time.Unix(v.At, 0)); age > codeLasts || age < -codeSkew {
		return deskArgs{}, code("too_late")
	}
	return v.deskArgs, nil
}
