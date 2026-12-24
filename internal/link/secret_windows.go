package link

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"
	"unsafe"
)

var (
	crypt32   = syscall.NewLazyDLL("crypt32.dll")
	kernel32  = syscall.NewLazyDLL("kernel32.dll")
	protect   = crypt32.NewProc("CryptProtectData")
	unprotect = crypt32.NewProc("CryptUnprotectData")
	localFree = kernel32.NewProc("LocalFree")
)

type blob struct {
	size uint32
	data *byte
}

// dpapi encrypts or decrypts with a key that Windows keeps for this user.
func dpapi(p *syscall.LazyProc, in []byte) ([]byte, error) {
	if len(in) == 0 {
		return nil, errors.New("empty value")
	}
	var out blob
	const noPrompt = 1
	r, _, err := p.Call(uintptr(unsafe.Pointer(&blob{uint32(len(in)), &in[0]})), 0, 0, 0, 0, noPrompt, uintptr(unsafe.Pointer(&out)))
	if r == 0 {
		return nil, err
	}
	defer localFree.Call(uintptr(unsafe.Pointer(out.data)))
	return append([]byte(nil), unsafe.Slice(out.data, out.size)...), nil
}

type sealedFile string

// Store is a file next to link.json whose values only this user can decrypt.
func Store(p Places) Secrets {
	return sealedFile(filepath.Join(filepath.Dir(p.Config), "secrets.json"))
}

func (f sealedFile) all() (map[string]string, error) {
	m := map[string]string{}
	b, err := os.ReadFile(string(f))
	if errors.Is(err, fs.ErrNotExist) {
		return m, nil
	}
	if err != nil {
		return nil, err
	}
	return m, json.Unmarshal(b, &m)
}

func (f sealedFile) Get(name string) (string, bool, error) {
	m, err := f.all()
	if err != nil || m[name] == "" {
		return "", false, err
	}
	b, err := base64.StdEncoding.DecodeString(m[name])
	if err != nil {
		return "", false, err
	}
	v, err := dpapi(unprotect, b)
	return string(v), err == nil, err
}

func (f sealedFile) Set(name, value string) error {
	m, err := f.all()
	if err != nil {
		return err
	}
	b, err := dpapi(protect, []byte(value))
	if err != nil {
		return err
	}
	m[name] = base64.StdEncoding.EncodeToString(b)
	return writeFile(string(f), m)
}
