package main

import (
	"bufio"
	"cmp"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/adityahimaone/orbit/internal/link"
)

// The desktop app brings this program along. It starts "orbit-link desk" to set a computer up and
// to put this version in the place of an older one: one line of JSON in, one line out, the same as
// on the socket. The values travel through the input, because arguments are visible to others.

type deskArgs struct {
	URL    string `json:"url"`
	ID     string `json:"id"`
	Secret string `json:"secret"`
}

// handArgs are for a setup that comes from another computer.
type handArgs struct {
	File string `json:"file"`
	Code string `json:"code"`
}

func code(c string) error { return &link.Error{Code: c} }

func deskOnce(p link.Places, in io.Reader, out io.Writer) error {
	var ask struct {
		Op   string          `json:"op"`
		Args json.RawMessage `json:"args"`
	}
	line, err := bufio.NewReader(io.LimitReader(in, 64*1024)).ReadBytes('\n')
	if err != nil || json.Unmarshal(line, &ask) != nil {
		return errors.New("this command is for the desktop app")
	}
	var a deskArgs
	var h handArgs
	if len(ask.Args) > 0 && (json.Unmarshal(ask.Args, &a) != nil || json.Unmarshal(ask.Args, &h) != nil) {
		return errors.New("this command is for the desktop app")
	}
	res, err := deskDo(p, ask.Op, a, h)
	reply := map[string]any{"ok": true, "result": res}
	if err != nil {
		e := &link.Error{Code: "failed"}
		errors.As(err, &e)
		reply = map[string]any{"ok": false, "code": e.Code}
	}
	return json.NewEncoder(out).Encode(reply)
}

func deskDo(p link.Places, op string, a deskArgs, h handArgs) (any, error) {
	if op == "version" {
		return map[string]any{"version": link.Version, "built": link.Built()}, nil
	}
	if !link.Desktop && os.Getenv("ORBIT_LINK_DESK") == "" { // which tests set
		return nil, code("not_here")
	}
	store := link.Store(p)
	switch op {
	case "about":
	case "pack":
		return pack(store, time.Now())
	case "setup", "unpack":
		if op == "unpack" {
			var err error
			if a, err = unpack(h.File, h.Code, time.Now()); err != nil {
				return nil, err
			}
		}
		if err := enter(store, a); err != nil {
			return nil, err
		}
		if _, err := os.Stat(p.Config); errors.Is(err, fs.ErrNotExist) {
			if _, err := link.Import(p, store, nil); err != nil {
				return nil, code("not_saved")
			}
		}
		if _, err := link.Key(p.Key); err != nil {
			return nil, code("not_saved")
		}
	case "install":
		return nil, replace(p)
	default:
		return nil, code("bad_request")
	}
	return deskAbout(p, store)
}

// deskAbout says what is there. A secret never leaves its store.
func deskAbout(p link.Places, store link.Secrets) (any, error) {
	out := map[string]any{"key": "", "url": "", "id": false, "secret": false}
	if _, err := os.Stat(p.Key); err == nil {
		key, err := link.Key(p.Key)
		if err != nil {
			return nil, code("not_saved")
		}
		out["key"] = link.Public(key)
	}
	for field, name := range map[string]string{"url": link.OrbitURL, "id": link.AccessID, "secret": link.AccessSecret} {
		v, ok, err := store.Get(name)
		if err != nil {
			return nil, code("no_store")
		}
		if field == "url" {
			out[field] = v
		} else {
			out[field] = ok
		}
	}
	return out, nil
}

// enter saves the three values. An empty one keeps what is there.
func enter(store link.Secrets, a deskArgs) error {
	values := [][2]string{{link.OrbitURL, link.Address(a.URL)}, {link.AccessID, strings.TrimSpace(a.ID)}, {link.AccessSecret, strings.TrimSpace(a.Secret)}}
	if v := values[0][1]; v != "" {
		u, err := url.Parse(v)
		if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
			return code("bad_address")
		}
		values[0][1] = "https://" + u.Host
	}
	// All of them are looked at before the first is saved.
	for _, v := range values {
		if v[1] == "" {
			if _, ok, err := store.Get(v[0]); err != nil {
				return code("no_store")
			} else if !ok {
				return code("missing_value")
			}
		} else if len(v[1]) > 500 || strings.ContainsAny(v[1], " \t\r\n") {
			return code("bad_value")
		}
	}
	for _, v := range values {
		if v[1] != "" && store.Set(v[0], v[1]) != nil {
			return code("no_store")
		}
	}
	return nil
}

// replace puts this program where the installed one is, or in a place of its own, and starts it.
func replace(p link.Places) error {
	bin, err := os.Executable()
	if err != nil {
		return err
	}
	to := installed()
	if to == "" {
		to = home(p)
	}
	if real, err := filepath.EvalSymlinks(to); err == nil {
		to = real
	}
	// One that is set up already is replaced even when its files have a mistake: only the new one
	// can tell the app which.
	known := installed() != ""
	undo, err := copyTo(bin, to)
	if err != nil {
		return code("not_saved")
	}
	if err := installAt(to, p, known); err != nil {
		undo()
		return err
	}
	return nil
}

func installAt(bin string, p link.Places, known bool) error {
	if !known {
		if _, err := link.Load(p.Config); err != nil {
			return code("bad_config")
		}
		// A server without its secret only stays away itself, so this asks for those of Orbit.
		missing, err := link.LoadSecrets(link.Store(p), nil)
		if err != nil {
			return code("no_store")
		}
		if len(missing) > 0 {
			return code("missing_value")
		}
	}
	if err := install(bin, p); err != nil {
		return code("not_started")
	}
	return nil
}

// spare is a free name for the program that is replaced. One of before can still run, and then
// Windows does not let go of it.
func spare(to string) string {
	free := ""
	for n := range 9 {
		name := to + ".old"
		if n > 0 {
			name += strconv.Itoa(n)
		}
		if err := os.Remove(name); free == "" && (err == nil || errors.Is(err, fs.ErrNotExist)) {
			free = name
		}
	}
	return cmp.Or(free, to+".old")
}

// copyTo replaces a program in one step. The old one stays next to it until the next time, which
// Windows needs while it runs, and undo puts it back.
func copyTo(from, to string) (undo func(), err error) {
	a, err := os.Stat(from)
	if err != nil {
		return nil, err
	}
	if b, err := os.Stat(to); err == nil && os.SameFile(a, b) {
		return func() {}, nil
	}
	if err := os.MkdirAll(filepath.Dir(to), 0o700); err != nil {
		return nil, err
	}
	src, err := os.Open(from)
	if err != nil {
		return nil, err
	}
	defer src.Close()
	fresh, old := to+".new", spare(to)
	dst, err := os.OpenFile(fresh, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return nil, err
	}
	_, err = io.Copy(dst, src)
	if err = errors.Join(err, dst.Close()); err != nil {
		return nil, errors.Join(err, os.Remove(fresh))
	}
	had := os.Rename(to, old) == nil
	undo = func() {
		if had {
			_ = os.Remove(to)
			_ = os.Rename(old, to)
		}
	}
	if err := os.Rename(fresh, to); err != nil {
		undo()
		return nil, err
	}
	return undo, nil
}
