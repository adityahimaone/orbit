// Package renewal keeps manually entered subscription and domain renewal dates.
// It writes only to Orbit's own database and never pays anything.
package renewal

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/adityahimaone/orbit/internal/module"
)

type Item struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	Due    string `json:"due"`   // YYYY-MM-DD
	Cycle  string `json:"cycle"` // once | monthly | yearly
	Amount string `json:"amount"`
	Days   int    `json:"days"`
}

type Module struct {
	DB   *sql.DB
	Demo bool
	Now  func() time.Time
}

func (m *Module) now() time.Time {
	if m.Now != nil {
		return m.Now()
	}
	return time.Now()
}

func (m *Module) ID() string { return "renewal" }

func (m *Module) Pollers() []module.Poller {
	return []module.Poller{{Source: "renewal", Interval: time.Hour, Timeout: 5 * time.Second, StaleAfter: 3 * time.Hour,
		Fetch: func(ctx context.Context) (any, time.Time, error) {
			items, err := m.list(ctx)
			return items, m.now(), err
		}}}
}

func daysUntil(due string, now time.Time) int {
	d, err := time.ParseInLocation(time.DateOnly, due, now.Location())
	if err != nil {
		return 0
	}
	y, mo, day := now.Date()
	today := time.Date(y, mo, day, 0, 0, 0, 0, now.Location())
	return int(d.Sub(today).Round(24*time.Hour) / (24 * time.Hour))
}

func (m *Module) list(ctx context.Context) ([]Item, error) {
	rows, err := m.DB.QueryContext(ctx, `SELECT id, name, due, cycle, amount FROM renewals ORDER BY due, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Item{}
	for rows.Next() {
		var i Item
		if err := rows.Scan(&i.ID, &i.Name, &i.Due, &i.Cycle, &i.Amount); err != nil {
			return nil, err
		}
		i.Days = daysUntil(i.Due, m.now())
		out = append(out, i)
	}
	return out, rows.Err()
}

// next moves a date one cycle ahead, clamping to the end of shorter months.
func next(due, cycle string) (string, bool) {
	d, err := time.Parse(time.DateOnly, due)
	if err != nil {
		return "", false
	}
	months := map[string]int{"monthly": 1, "yearly": 12}[cycle]
	if months == 0 {
		return "", false
	}
	first := time.Date(d.Year(), d.Month()+time.Month(months), 1, 0, 0, 0, 0, time.UTC)
	last := first.AddDate(0, 1, -1).Day()
	return first.AddDate(0, 0, min(d.Day(), last)-1).Format(time.DateOnly), true
}

func valid(i *Item) bool {
	i.Name, i.Amount = strings.TrimSpace(i.Name), strings.TrimSpace(i.Amount)
	_, err := time.Parse(time.DateOnly, i.Due)
	return err == nil && i.Name != "" && len(i.Name) <= 100 && len(i.Amount) <= 40 &&
		(i.Cycle == "once" || i.Cycle == "monthly" || i.Cycle == "yearly")
}

func respond(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func (m *Module) Routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/m/renewal/list", func(w http.ResponseWriter, r *http.Request) {
		items, err := m.list(r.Context())
		if err != nil {
			respond(w, 500, map[string]string{"error": "database"})
			return
		}
		respond(w, 200, map[string]any{"items": items})
	})
}

// WriteRoutes are guarded and audited by the server.
func (m *Module) WriteRoutes(mux *http.ServeMux) {
	done := func(w http.ResponseWriter, res sql.Result, err error) {
		if err != nil {
			respond(w, 500, map[string]string{"error": "database"})
			return
		}
		if n, _ := res.RowsAffected(); n != 1 {
			respond(w, 404, map[string]string{"error": "tidak ditemukan"})
			return
		}
		respond(w, 200, map[string]bool{"ok": true})
	}
	mux.HandleFunc("POST /api/m/renewal/items", func(w http.ResponseWriter, r *http.Request) {
		var i Item
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&i) != nil || !valid(&i) {
			respond(w, 400, map[string]string{"error": "isian tidak valid"})
			return
		}
		res, err := m.DB.ExecContext(r.Context(), `INSERT INTO renewals (name, due, cycle, amount) VALUES (?,?,?,?)`, i.Name, i.Due, i.Cycle, i.Amount)
		done(w, res, err)
	})
	mux.HandleFunc("PUT /api/m/renewal/items/{id}", func(w http.ResponseWriter, r *http.Request) {
		var i Item
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&i) != nil || !valid(&i) {
			respond(w, 400, map[string]string{"error": "isian tidak valid"})
			return
		}
		res, err := m.DB.ExecContext(r.Context(), `UPDATE renewals SET name = ?, due = ?, cycle = ?, amount = ? WHERE id = ?`, i.Name, i.Due, i.Cycle, i.Amount, r.PathValue("id"))
		done(w, res, err)
	})
	mux.HandleFunc("POST /api/m/renewal/items/{id}/renew", func(w http.ResponseWriter, r *http.Request) {
		id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
		var due, cycle string
		if m.DB.QueryRowContext(r.Context(), `SELECT due, cycle FROM renewals WHERE id = ?`, id).Scan(&due, &cycle) != nil {
			respond(w, 404, map[string]string{"error": "tidak ditemukan"})
			return
		}
		n, ok := next(due, cycle)
		if !ok {
			respond(w, 400, map[string]string{"error": "item sekali bayar tidak bisa diperpanjang"})
			return
		}
		// Matching the old date stops a double click from skipping a cycle.
		res, err := m.DB.ExecContext(r.Context(), `UPDATE renewals SET due = ? WHERE id = ? AND due = ?`, n, id, due)
		done(w, res, err)
	})
	mux.HandleFunc("DELETE /api/m/renewal/items/{id}", func(w http.ResponseWriter, r *http.Request) {
		res, err := m.DB.ExecContext(r.Context(), `DELETE FROM renewals WHERE id = ?`, r.PathValue("id"))
		done(w, res, err)
	})
}

func (m *Module) Attention(ctx context.Context, _ module.Sources) ([]module.Item, error) {
	items, err := m.list(ctx)
	if err != nil {
		return nil, err
	}
	var out []module.Item
	for _, i := range items {
		if i.Days > 7 {
			continue
		}
		sev, title := "warn", fmt.Sprintf("%s jatuh tempo %d hari lagi", i.Name, i.Days)
		switch {
		case i.Days < 0:
			sev, title = "danger", fmt.Sprintf("%s lewat %d hari", i.Name, -i.Days)
		case i.Days == 0:
			sev, title = "danger", i.Name+" jatuh tempo hari ini"
		}
		out = append(out, module.Item{Key: fmt.Sprintf("renewal:%d:%s", i.ID, i.Due), Module: "renewal", Severity: sev, Title: title, Detail: "Input manual, " + i.Due})
	}
	return out, nil
}

// Seed adds sample rows in demo mode only, when the table is empty.
func (m *Module) Seed(ctx context.Context) error {
	if !m.Demo {
		return nil
	}
	day := func(n int) string { return m.now().AddDate(0, 0, n).Format(time.DateOnly) }
	_, err := m.DB.ExecContext(ctx, `INSERT INTO renewals (name, due, cycle, amount)
		SELECT * FROM (VALUES ('Langganan AI', ?, 'monthly', 'USD 20'), ('Domain', ?, 'yearly', '')) WHERE NOT EXISTS (SELECT 1 FROM renewals)`, day(3), day(40))
	return err
}
