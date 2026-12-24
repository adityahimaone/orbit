// Package module is the contract every Orbit feature implements, plus the
// registry that polls sources and applies the per-module kill switch.
package module

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"sync"
	"time"
)

type Poller struct {
	Source                        string
	Interval, Timeout, StaleAfter time.Duration
	// Fetch returns the payload and the time the data was actually collected.
	Fetch func(context.Context) (any, time.Time, error)
}

type Item struct {
	Key      string `json:"key"`
	Module   string `json:"module"`
	Severity string `json:"severity"` // "danger" | "warn"
	Title    string `json:"title"`
	Detail   string `json:"detail"`
}

type Module interface {
	ID() string
	Routes(mux *http.ServeMux) // under /api/m/{id}/, read scope
	Pollers() []Poller
	Attention(ctx context.Context, src Sources) ([]Item, error)
}

// Writer is implemented by modules that change Orbit's own data. External
// systems stay read only.
type Writer interface {
	WriteRoutes(mux *http.ServeMux)
}

type State struct {
	Source  string          `json:"source"`
	State   string          `json:"state"` // live | stale | never
	OkAt    int64           `json:"ok_at"`
	TriedAt int64           `json:"tried_at"`
	Error   string          `json:"error,omitempty"`
	Payload json.RawMessage `json:"-"`
}

// Sources reads cached poll results.
type Sources interface {
	Get(ctx context.Context, p Poller) (State, error)
}

type Registry struct {
	DB      *sql.DB
	Changed func()
	Now     func() time.Time
	modules []Module
	mu      sync.Mutex // serialises attention updates
}

func (r *Registry) Register(m Module) { r.modules = append(r.modules, m) }
func (r *Registry) Modules() []Module { return r.modules }

func (r *Registry) now() time.Time {
	if r.Now != nil {
		return r.Now()
	}
	return time.Now()
}

func (r *Registry) Enabled(ctx context.Context, id string) (bool, error) {
	var on bool
	err := r.DB.QueryRowContext(ctx, `SELECT enabled FROM modules WHERE id = ?`, id).Scan(&on)
	if errors.Is(err, sql.ErrNoRows) {
		return true, nil
	}
	return on, err
}

var ErrUnknown = errors.New("unknown module")

func (r *Registry) SetEnabled(ctx context.Context, id string, on bool) error {
	for _, m := range r.modules {
		if m.ID() == id {
			_, err := r.DB.ExecContext(ctx, `INSERT INTO modules VALUES (?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled`, id, on)
			return err
		}
	}
	return ErrUnknown
}

// Get reports cached data with its age. A failed poll never moves ok_at, so old
// data can not look live.
func (r *Registry) Get(ctx context.Context, p Poller) (State, error) {
	s := State{Source: p.Source, State: "never"}
	var ok sql.NullInt64
	err := r.DB.QueryRowContext(ctx, `SELECT payload, ok_at, tried_at, error FROM source_state WHERE source = ?`, p.Source).Scan(&s.Payload, &ok, &s.TriedAt, &s.Error)
	if errors.Is(err, sql.ErrNoRows) {
		return s, nil
	}
	if err != nil || !ok.Valid {
		return s, err
	}
	s.OkAt, s.State = ok.Int64, "live"
	if r.now().Sub(time.Unix(ok.Int64, 0)) > p.StaleAfter {
		s.State = "stale"
	}
	return s, nil
}

// Poll runs one fetch and refreshes the module's attention items.
func (r *Registry) Poll(ctx context.Context, m Module, p Poller) error {
	if on, err := r.Enabled(ctx, m.ID()); err != nil || !on {
		return err
	}
	fctx, cancel := context.WithTimeout(ctx, p.Timeout)
	payload, at, ferr := p.Fetch(fctx)
	cancel()
	now := r.now().Unix()
	var err error
	if ferr != nil {
		_, err = r.DB.ExecContext(ctx, `INSERT INTO source_state (source, tried_at, error) VALUES (?,?,?)
			ON CONFLICT(source) DO UPDATE SET tried_at=excluded.tried_at, error=excluded.error`, p.Source, now, ferr.Error())
	} else {
		b, merr := json.Marshal(payload)
		if merr != nil {
			return merr
		}
		_, err = r.DB.ExecContext(ctx, `INSERT INTO source_state (source, payload, ok_at, tried_at, error) VALUES (?,?,?,?,'')
			ON CONFLICT(source) DO UPDATE SET payload=excluded.payload, ok_at=excluded.ok_at, tried_at=excluded.tried_at, error=''`, p.Source, b, at.Unix(), now)
	}
	if err != nil {
		return err
	}
	if err := r.Refresh(ctx, m); err != nil {
		return err
	}
	if err := r.sample(ctx, m); err != nil {
		return err
	}
	if r.Changed != nil {
		r.Changed()
	}
	return nil
}

// Refresh upserts attention items by stable key and resolves the ones gone.
func (r *Registry) Refresh(ctx context.Context, m Module) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	items, err := m.Attention(ctx, r)
	if err != nil {
		return err
	}
	tx, err := r.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := r.now().Unix()
	if _, err := tx.ExecContext(ctx, `UPDATE attention SET resolved_at = ? WHERE module = ? AND resolved_at IS NULL`, -1, m.ID()); err != nil {
		return err
	}
	for _, it := range items {
		if _, err := tx.ExecContext(ctx, `INSERT INTO attention (key, module, severity, title, detail, first_seen) VALUES (?,?,?,?,?,?)
			ON CONFLICT(key) DO UPDATE SET severity=excluded.severity, title=excluded.title, detail=excluded.detail,
			first_seen=CASE WHEN attention.resolved_at > 0 THEN excluded.first_seen ELSE attention.first_seen END,
			snoozed_until=CASE WHEN attention.resolved_at > 0 THEN NULL ELSE attention.snoozed_until END,
			resolved_at=NULL`, it.Key, m.ID(), it.Severity, it.Title, it.Detail, now); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE attention SET resolved_at = ? WHERE module = ? AND resolved_at = -1`, now, m.ID()); err != nil {
		return err
	}
	return tx.Commit()
}

// Open returns unresolved, unsnoozed items from enabled modules.
func (r *Registry) Open(ctx context.Context) ([]Item, error) {
	rows, err := r.DB.QueryContext(ctx, `SELECT key, module, severity, title, detail FROM attention
		WHERE resolved_at IS NULL AND COALESCE(snoozed_until, 0) <= ?
		AND module NOT IN (SELECT id FROM modules WHERE enabled = 0)
		ORDER BY CASE severity WHEN 'danger' THEN 0 ELSE 1 END, first_seen`, r.now().Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Item{}
	for rows.Next() {
		var it Item
		if err := rows.Scan(&it.Key, &it.Module, &it.Severity, &it.Title, &it.Detail); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

func (r *Registry) Snooze(ctx context.Context, key string, d time.Duration) (bool, error) {
	res, err := r.DB.ExecContext(ctx, `UPDATE attention SET snoozed_until = ? WHERE key = ? AND resolved_at IS NULL`, r.now().Add(d).Unix(), key)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

// Run polls every source until ctx ends. Attention is also re-evaluated on each
// tick so a source that stops answering still raises an item.
func (r *Registry) Run(ctx context.Context) {
	var wg sync.WaitGroup
	for _, m := range r.modules {
		for _, p := range m.Pollers() {
			wg.Go(func() {
				t := time.NewTicker(p.Interval)
				defer t.Stop()
				for {
					if err := r.Poll(ctx, m, p); err != nil && ctx.Err() == nil {
						slog.Error("poll", "source", p.Source, "err", err)
					}
					select {
					case <-ctx.Done():
						return
					case <-t.C:
					}
				}
			})
		}
	}
	wg.Wait()
}
