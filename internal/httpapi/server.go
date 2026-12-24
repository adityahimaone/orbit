// Package httpapi wires the guards and routes. Order for every API request:
// Access JWT, passkey session, origin check on writes, module switch, audit.
package httpapi

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/adityahimaone/orbit/internal/audit"
	"github.com/adityahimaone/orbit/internal/auth"
	"github.com/adityahimaone/orbit/internal/module"
)

type Server struct {
	Origin   string
	Secure   bool
	Demo     bool
	Access   interface{ Check(*http.Request) error } // nil only in dev mode
	Sessions auth.Sessions
	Pin      auth.Pin
	Passkeys *auth.Passkeys
	Audit    audit.Log
	Registry *module.Registry
	Static   fs.FS
	Hub      *Hub

	Integrations []Integration

	limit limiter
}

// AccessCheck adapts auth.Access to a request.
type AccessCheck struct{ *auth.Access }

func (a AccessCheck) Check(r *http.Request) error {
	return a.Validate(r.Context(), r.Header.Get("Cf-Access-Jwt-Assertion"))
}

func (s *Server) cookieName() string {
	if s.Secure {
		return "__Host-orbit"
	}
	return "orbit"
}

func (s *Server) token(r *http.Request) string {
	c, err := r.Cookie(s.cookieName())
	if err != nil {
		return ""
	}
	return c.Value
}

func (s *Server) setCookie(w http.ResponseWriter, v string, maxAge int) {
	http.SetCookie(w, &http.Cookie{Name: s.cookieName(), Value: v, Path: "/", MaxAge: maxAge, HttpOnly: true, Secure: s.Secure, SameSite: http.SameSiteStrictMode})
}

func reply(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, msg string) {
	reply(w, code, map[string]string{"error": msg})
}

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(v); err != nil {
		fail(w, http.StatusBadRequest, "bad request")
		return false
	}
	return true
}

// record writes the audit entry first; no entry means no action.
func (s *Server) record(w http.ResponseWriter, r *http.Request, action, target string) bool {
	if err := s.Audit.Add(r.Context(), "owner", action, target); err != nil {
		fail(w, http.StatusInternalServerError, "audit unavailable")
		return false
	}
	return true
}

// session guards a handler with a live, unlocked session.
func (s *Server) session(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		switch err := s.Sessions.Check(r.Context(), s.token(r), false); {
		case errors.Is(err, auth.ErrLocked):
			fail(w, http.StatusLocked, "locked")
		case err != nil:
			fail(w, http.StatusUnauthorized, "unauthorized")
		default:
			h(w, r)
		}
	}
}

func (s *Server) start(w http.ResponseWriter, r *http.Request) bool {
	t, err := s.Sessions.Create(r.Context(), r.UserAgent())
	if err != nil {
		fail(w, http.StatusInternalServerError, "session")
		return false
	}
	s.setCookie(w, t, int(auth.Lifetime.Seconds()))
	return true
}

func (s *Server) Handler() http.Handler {
	api := http.NewServeMux()
	auths := func(pattern string, h http.HandlerFunc) {
		api.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			if !s.limit.allow(30, time.Minute) {
				fail(w, http.StatusTooManyRequests, "terlalu banyak percobaan")
				return
			}
			h(w, r)
		})
	}

	api.HandleFunc("GET /api/auth/state", func(w http.ResponseWriter, r *http.Request) {
		err := s.Sessions.Check(r.Context(), s.token(r), false)
		var passkeys, pins int
		if e := s.Sessions.DB.QueryRowContext(r.Context(), `SELECT (SELECT COUNT(*) FROM credentials), (SELECT COUNT(*) FROM pin)`).Scan(&passkeys, &pins); e != nil {
			fail(w, http.StatusInternalServerError, "database")
			return
		}
		reply(w, 200, map[string]any{"authed": err == nil, "locked": errors.Is(err, auth.ErrLocked), "has_passkey": passkeys > 0, "has_pin": pins > 0, "demo": s.Demo})
	})

	auths("POST /api/auth/register/start", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Code string }
		if !decode(w, r, &in) {
			return
		}
		if s.Sessions.Check(r.Context(), s.token(r), false) == nil {
			in.Code = ""
			if !s.fresh(w, r) {
				return
			}
		} else if !s.Passkeys.CodeValid(r.Context(), in.Code) {
			s.record(w, r, "passkey.register.denied", "")
			fail(w, http.StatusUnauthorized, "kode tidak berlaku")
			return
		}
		opts, id, err := s.Passkeys.BeginRegister(r.Context(), in.Code)
		if err != nil {
			fail(w, http.StatusInternalServerError, "passkey")
			return
		}
		reply(w, 200, map[string]any{"id": id, "options": opts})
	})
	auths("POST /api/auth/register/finish", func(w http.ResponseWriter, r *http.Request) {
		label := strings.TrimSpace(r.URL.Query().Get("label"))
		if label == "" || len(label) > 64 {
			label = "passkey"
		}
		if !s.record(w, r, "passkey.register", label) {
			return
		}
		if err := s.Passkeys.FinishRegister(r.Context(), r.URL.Query().Get("id"), label, r); err != nil {
			fail(w, http.StatusUnauthorized, "registrasi gagal")
			return
		}
		if s.start(w, r) {
			reply(w, 200, map[string]bool{"ok": true})
		}
	})
	auths("POST /api/auth/login/start", func(w http.ResponseWriter, r *http.Request) {
		opts, id, err := s.Passkeys.BeginLogin(r.Context())
		if err != nil {
			fail(w, http.StatusUnauthorized, "belum ada passkey")
			return
		}
		reply(w, 200, map[string]any{"id": id, "options": opts})
	})
	auths("POST /api/auth/login/finish", func(w http.ResponseWriter, r *http.Request) {
		if err := s.Passkeys.FinishLogin(r.Context(), r.URL.Query().Get("id"), r); err != nil {
			s.record(w, r, "login.denied", "")
			fail(w, http.StatusUnauthorized, "login gagal")
			return
		}
		if !s.record(w, r, "login", "") {
			return
		}
		if old := s.token(r); old != "" {
			s.Sessions.Delete(r.Context(), old)
		}
		if s.start(w, r) {
			reply(w, 200, map[string]bool{"ok": true})
		}
	})
	api.HandleFunc("POST /api/auth/logout", func(w http.ResponseWriter, r *http.Request) {
		// Logout always ends the session, even if the audit write fails.
		s.Audit.Add(r.Context(), "owner", "logout", "")
		if err := s.Sessions.Delete(r.Context(), s.token(r)); err != nil {
			fail(w, http.StatusInternalServerError, "database")
			return
		}
		s.setCookie(w, "", -1)
		reply(w, 200, map[string]bool{"ok": true})
	})
	// Only real user input calls ping, so background refresh can not keep an
	// idle screen unlocked.
	api.HandleFunc("POST /api/auth/ping", s.session(func(w http.ResponseWriter, r *http.Request) {
		if err := s.Sessions.Check(r.Context(), s.token(r), true); err != nil {
			fail(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		reply(w, 200, map[string]bool{"ok": true})
	}))
	auths("POST /api/auth/pin", s.session(func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Pin string }
		if !decode(w, r, &in) || !s.record(w, r, "pin.set", "") {
			return
		}
		if err := s.Pin.Set(r.Context(), in.Pin); err != nil {
			fail(w, http.StatusBadRequest, "PIN minimal 6 karakter")
			return
		}
		reply(w, 200, map[string]bool{"ok": true})
	}))
	auths("POST /api/auth/unlock", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Pin string }
		if !decode(w, r, &in) {
			return
		}
		t := s.token(r)
		if err := s.Sessions.Check(r.Context(), t, false); !errors.Is(err, auth.ErrLocked) {
			fail(w, http.StatusUnauthorized, "tidak ada sesi terkunci")
			return
		}
		switch err := s.Pin.Verify(r.Context(), in.Pin); {
		case errors.Is(err, auth.ErrPinTooBad):
			s.Audit.Add(r.Context(), "owner", "pin.locked_out", "")
			s.Sessions.Delete(r.Context(), t)
			s.Pin.Reset(r.Context())
			s.setCookie(w, "", -1)
			fail(w, http.StatusUnauthorized, "terlalu banyak PIN salah, masuk lagi dengan passkey")
		case err != nil:
			s.record(w, r, "unlock.denied", "")
			fail(w, http.StatusForbidden, "PIN salah")
		default:
			if !s.record(w, r, "unlock", "") {
				return
			}
			if err := s.Sessions.Unlock(r.Context(), t); err != nil {
				fail(w, http.StatusInternalServerError, "session")
				return
			}
			reply(w, 200, map[string]bool{"ok": true})
		}
	})

	api.HandleFunc("GET /api/attention", s.session(func(w http.ResponseWriter, r *http.Request) {
		items, err := s.Registry.Open(r.Context())
		if err != nil {
			fail(w, http.StatusInternalServerError, "database")
			return
		}
		reply(w, 200, items)
	}))
	api.HandleFunc("POST /api/attention/{key}/snooze", s.session(func(w http.ResponseWriter, r *http.Request) {
		key := r.PathValue("key")
		if !s.record(w, r, "attention.snooze", key) {
			return
		}
		ok, err := s.Registry.Snooze(r.Context(), key, 24*time.Hour)
		if err != nil || !ok {
			fail(w, http.StatusNotFound, "tidak ditemukan")
			return
		}
		s.Hub.Publish()
		reply(w, 200, map[string]bool{"ok": true})
	}))
	api.HandleFunc("GET /api/modules", s.session(func(w http.ResponseWriter, r *http.Request) {
		out := []map[string]any{}
		for _, m := range s.Registry.Modules() {
			on, err := s.Registry.Enabled(r.Context(), m.ID())
			if err != nil {
				fail(w, http.StatusInternalServerError, "database")
				return
			}
			out = append(out, map[string]any{"id": m.ID(), "enabled": on})
		}
		reply(w, 200, out)
	}))
	api.HandleFunc("PUT /api/modules/{id}", s.session(func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Enabled *bool }
		if !decode(w, r, &in) || in.Enabled == nil {
			return
		}
		id := r.PathValue("id")
		action := "module.disable"
		if *in.Enabled {
			action = "module.enable"
		}
		if !s.record(w, r, action, id) {
			return
		}
		if err := s.Registry.SetEnabled(r.Context(), id, *in.Enabled); err != nil {
			fail(w, http.StatusNotFound, "modul tidak dikenal")
			return
		}
		s.Hub.Publish()
		reply(w, 200, map[string]bool{"ok": true})
	}))
	api.HandleFunc("GET /api/events", s.session(s.events))
	s.accountRoutes(api, auths)

	for _, m := range s.Registry.Modules() {
		read, write, id := http.NewServeMux(), http.NewServeMux(), m.ID()
		m.Routes(read)
		writer, writable := m.(module.Writer)
		if writable {
			writer.WriteRoutes(write)
		}
		api.HandleFunc("/api/m/"+id+"/", s.session(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodGet && !writable {
				fail(w, http.StatusMethodNotAllowed, "read only")
				return
			}
			if on, err := s.Registry.Enabled(r.Context(), id); err != nil || !on {
				fail(w, http.StatusForbidden, "modul dimatikan")
				return
			}
			if r.Method == http.MethodGet {
				read.ServeHTTP(w, r)
				return
			}
			if !s.record(w, r, "module.write", r.Method+" "+r.URL.Path) {
				return
			}
			write.ServeHTTP(w, r)
			for _, p := range m.Pollers() { // refresh attention items
				if err := s.Registry.Poll(r.Context(), m, p); err != nil {
					slog.Error("refresh after write", "module", id, "err", err)
				}
			}
		}))
	}

	static := spa(s.Static)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		if s.Access != nil {
			if err := s.Access.Check(r); err != nil {
				fail(w, http.StatusForbidden, "access token required")
				return
			}
		}
		if !strings.HasPrefix(r.URL.Path, "/api/") {
			static.ServeHTTP(w, r)
			return
		}
		h.Set("Cache-Control", "no-store")
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get("Origin") != s.Origin {
			fail(w, http.StatusForbidden, "bad origin")
			return
		}
		api.ServeHTTP(w, r)
	})
}

func spa(files fs.FS) http.Handler {
	fileServer := http.FileServerFS(files)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
			r.URL.Path = "/"
		}
		fileServer.ServeHTTP(w, r)
	})
}

type limiter struct {
	mu    sync.Mutex
	since time.Time
	n     int
}

// One owner, one bucket: Orbit has a single user behind Access.
func (l *limiter) allow(max int, window time.Duration) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if time.Since(l.since) > window {
		l.since, l.n = time.Now(), 0
	}
	l.n++
	return l.n <= max
}
