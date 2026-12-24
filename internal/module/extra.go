package module

import (
	"context"
	"errors"
	"time"
)

// Sampler is implemented by modules that keep a short history of numbers.
// It must leave out anything that is not live, so charts never show old data.
type Sampler interface {
	Samples(ctx context.Context, src Sources) (map[string]float64, error)
}

const (
	bucket = 10 * time.Minute
	keep   = 7 * 24 * time.Hour
)

// Record stores one value per key and bucket and drops points older than a week.
func (r *Registry) Record(ctx context.Context, at time.Time, values map[string]float64) error {
	slot := at.Truncate(bucket).Unix()
	for k, v := range values {
		if _, err := r.DB.ExecContext(ctx, `INSERT INTO history VALUES (?,?,?) ON CONFLICT(key, at) DO UPDATE SET value=excluded.value`, k, slot, v); err != nil {
			return err
		}
	}
	_, err := r.DB.ExecContext(ctx, `DELETE FROM history WHERE at < ?`, r.now().Add(-keep).Unix())
	return err
}

func (r *Registry) sample(ctx context.Context, m Module) error {
	values := map[string]float64{}
	if s, ok := m.(Sampler); ok {
		v, err := s.Samples(ctx, r)
		if err != nil {
			return err
		}
		values = v
	}
	open, err := r.Open(ctx)
	if err != nil {
		return err
	}
	values["attention.open"] = float64(len(open))
	return r.Record(ctx, r.now(), values)
}

// History returns [unix seconds, value] points per key, oldest first.
func (r *Registry) History(ctx context.Context) (map[string][][2]float64, error) {
	rows, err := r.DB.QueryContext(ctx, `SELECT key, at, value FROM history WHERE at >= ? ORDER BY key, at`, r.now().Add(-keep).Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][][2]float64{}
	for rows.Next() {
		var k string
		var at, v float64
		if err := rows.Scan(&k, &at, &v); err != nil {
			return nil, err
		}
		out[k] = append(out[k], [2]float64{at, v})
	}
	return out, rows.Err()
}

type SourceInfo struct {
	State
	Module   string `json:"module"`
	Enabled  bool   `json:"enabled"`
	Interval int    `json:"interval_seconds"`
}

func (r *Registry) SourceList(ctx context.Context) ([]SourceInfo, error) {
	out := []SourceInfo{}
	for _, m := range r.modules {
		on, err := r.Enabled(ctx, m.ID())
		if err != nil {
			return nil, err
		}
		for _, p := range m.Pollers() {
			s, err := r.Get(ctx, p)
			if err != nil {
				return nil, err
			}
			out = append(out, SourceInfo{s, m.ID(), on, int(p.Interval.Seconds())})
		}
	}
	return out, nil
}

var ErrDisabled = errors.New("module disabled")

// PollNow runs one source outside its schedule.
func (r *Registry) PollNow(ctx context.Context, source string) error {
	for _, m := range r.modules {
		for _, p := range m.Pollers() {
			if p.Source != source {
				continue
			}
			if on, err := r.Enabled(ctx, m.ID()); err != nil || !on {
				return errors.Join(ErrDisabled, err)
			}
			return r.Poll(ctx, m, p)
		}
	}
	return ErrUnknown
}

type Snoozed struct {
	Item
	Until int64 `json:"until"`
}

func (r *Registry) Snoozed(ctx context.Context) ([]Snoozed, error) {
	rows, err := r.DB.QueryContext(ctx, `SELECT key, module, severity, title, detail, snoozed_until FROM attention
		WHERE resolved_at IS NULL AND snoozed_until > ? ORDER BY snoozed_until`, r.now().Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Snoozed{}
	for rows.Next() {
		var s Snoozed
		if err := rows.Scan(&s.Key, &s.Module, &s.Severity, &s.Title, &s.Detail, &s.Until); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (r *Registry) Wake(ctx context.Context, key string) (bool, error) {
	res, err := r.DB.ExecContext(ctx, `UPDATE attention SET snoozed_until = NULL WHERE key = ? AND resolved_at IS NULL`, key)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

type Event struct {
	At       int64  `json:"at"`
	Kind     string `json:"kind"` // opened | resolved | audit
	Module   string `json:"module"`
	Title    string `json:"title"`
	Severity string `json:"severity"`
}

// Activity merges problems that opened or cleared with the audit log.
func (r *Registry) Activity(ctx context.Context, limit int) ([]Event, error) {
	rows, err := r.DB.QueryContext(ctx, `
		SELECT first_seen, 'opened', module, title, severity FROM attention
		UNION ALL SELECT resolved_at, 'resolved', module, title, severity FROM attention WHERE resolved_at > 0
		UNION ALL SELECT at, 'audit', '', action, '' FROM audit
		ORDER BY 1 DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Event{}
	for rows.Next() {
		var e Event
		if err := rows.Scan(&e.At, &e.Kind, &e.Module, &e.Title, &e.Severity); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}
