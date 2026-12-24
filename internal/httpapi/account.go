package httpapi

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/adityahimaone/orbit/internal/auth"
	"github.com/adityahimaone/orbit/internal/module"
)

// Integration says whether a source is set up. It never carries a secret value.
type Integration struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Configured bool   `json:"configured"`
	Env        string `json:"env"`
	Scope      string `json:"scope"`
}

// fresh asks for a new passkey login before anything that changes who can sign in.
func (s *Server) fresh(w http.ResponseWriter, r *http.Request) bool {
	if s.Sessions.Fresh(r.Context(), s.token(r)) {
		return true
	}
	fail(w, http.StatusForbidden, "reauth")
	return false
}

func (s *Server) accountRoutes(api *http.ServeMux, limited func(string, http.HandlerFunc)) {
	get := func(pattern string, load func(r *http.Request) (any, error)) {
		api.HandleFunc(pattern, s.session(func(w http.ResponseWriter, r *http.Request) {
			v, err := load(r)
			if err != nil {
				fail(w, http.StatusInternalServerError, "database")
				return
			}
			reply(w, 200, v)
		}))
	}
	get("GET /api/account/passkeys", func(r *http.Request) (any, error) { return s.Passkeys.List(r.Context()) })
	get("GET /api/account/sessions", func(r *http.Request) (any, error) { return s.Sessions.List(r.Context(), s.token(r)) })
	get("GET /api/audit", func(r *http.Request) (any, error) {
		before, _ := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
		entries, err := s.Audit.List(r.Context(), before, 50)
		if err != nil {
			return nil, err
		}
		return map[string]any{"entries": entries, "intact": s.Audit.Verify(r.Context()) == nil}, nil
	})
	get("GET /api/sources", func(r *http.Request) (any, error) { return s.Registry.SourceList(r.Context()) })
	get("GET /api/history", func(r *http.Request) (any, error) { return s.Registry.History(r.Context()) })
	get("GET /api/activity", func(r *http.Request) (any, error) { return s.Registry.Activity(r.Context(), 40) })
	get("GET /api/attention/snoozed", func(r *http.Request) (any, error) { return s.Registry.Snoozed(r.Context()) })
	get("GET /api/integrations", func(*http.Request) (any, error) { return append([]Integration{}, s.Integrations...), nil })

	api.HandleFunc("PATCH /api/account/passkeys/{id}", s.session(func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Label string }
		if !decode(w, r, &in) {
			return
		}
		label := strings.TrimSpace(in.Label)
		if label == "" || len(label) > 64 {
			fail(w, http.StatusBadRequest, "nama 1 sampai 64 karakter")
			return
		}
		if !s.record(w, r, "passkey.rename", label) {
			return
		}
		if err := s.Passkeys.Rename(r.Context(), r.PathValue("id"), label); err != nil {
			fail(w, http.StatusNotFound, "tidak ditemukan")
			return
		}
		reply(w, 200, map[string]bool{"ok": true})
	}))
	// Removing a passkey usually means a device is gone, so other sessions end too.
	api.HandleFunc("DELETE /api/account/passkeys/{id}", s.session(func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if !s.fresh(w, r) || !s.record(w, r, "passkey.delete", id[:min(len(id), 12)]) {
			return
		}
		switch err := s.Passkeys.Delete(r.Context(), id); {
		case errors.Is(err, auth.ErrLastPasskey):
			fail(w, http.StatusConflict, "passkey terakhir tidak bisa dihapus")
		case errors.Is(err, auth.ErrNoPasskey):
			fail(w, http.StatusNotFound, "tidak ditemukan")
		case err != nil:
			fail(w, http.StatusInternalServerError, "database")
		default:
			if err := s.Sessions.RevokeOthers(r.Context(), s.token(r)); err != nil {
				fail(w, http.StatusInternalServerError, "database")
				return
			}
			reply(w, 200, map[string]bool{"ok": true})
		}
	}))
	api.HandleFunc("DELETE /api/account/sessions/{id}", s.session(func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if len(id) != 16 || !s.record(w, r, "session.revoke", id) {
			return
		}
		if ok, err := s.Sessions.Revoke(r.Context(), id); err != nil || !ok {
			fail(w, http.StatusNotFound, "tidak ditemukan")
			return
		}
		reply(w, 200, map[string]bool{"ok": true})
	}))
	api.HandleFunc("POST /api/auth/lock", s.session(func(w http.ResponseWriter, r *http.Request) {
		if !s.record(w, r, "lock", "") {
			return
		}
		if err := s.Sessions.Lock(r.Context(), s.token(r)); err != nil {
			fail(w, http.StatusInternalServerError, "session")
			return
		}
		reply(w, 200, map[string]bool{"ok": true})
	}))
	api.HandleFunc("POST /api/attention/{key}/wake", s.session(func(w http.ResponseWriter, r *http.Request) {
		key := r.PathValue("key")
		if !s.record(w, r, "attention.wake", key) {
			return
		}
		if ok, err := s.Registry.Wake(r.Context(), key); err != nil || !ok {
			fail(w, http.StatusNotFound, "tidak ditemukan")
			return
		}
		s.Hub.Publish()
		reply(w, 200, map[string]bool{"ok": true})
	}))
	limited("POST /api/sources/{source}/refresh", s.session(func(w http.ResponseWriter, r *http.Request) {
		source := r.PathValue("source")
		if !s.record(w, r, "source.refresh", source) {
			return
		}
		switch err := s.Registry.PollNow(r.Context(), source); {
		case errors.Is(err, module.ErrDisabled):
			fail(w, http.StatusForbidden, "modul dimatikan")
		case errors.Is(err, module.ErrUnknown):
			fail(w, http.StatusNotFound, "sumber tidak dikenal")
		case err != nil:
			fail(w, http.StatusInternalServerError, "gagal mengambil data")
		default:
			reply(w, 200, map[string]bool{"ok": true})
		}
	}))
}
