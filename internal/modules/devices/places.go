package devices

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/adityahimaone/orbit/internal/module"
)

// Tailscale reports no location, so the owner places devices on the map.
func (m *Module) place(ctx context.Context, byName map[string]*Node) error {
	if m.db == nil {
		return nil
	}
	rows, err := m.db.QueryContext(ctx, `SELECT name, lat, lon FROM places`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		var lat, lon float64
		if err := rows.Scan(&name, &lat, &lon); err != nil {
			return err
		}
		if n := byName[name]; n != nil {
			n.Lat, n.Lon = &lat, &lon
		}
	}
	return rows.Err()
}

// WriteRoutes are guarded and audited by the server.
func (m *Module) WriteRoutes(mux *http.ServeMux) {
	fail := func(w http.ResponseWriter, code int, msg string) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(code)
		json.NewEncoder(w).Encode(map[string]string{"error": msg})
	}
	done := func(w http.ResponseWriter, err error) {
		if err != nil {
			fail(w, http.StatusInternalServerError, "database")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"ok":true}`))
	}
	mux.HandleFunc("PUT /api/m/devices/places/{name}", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Lat, Lon *float64 }
		name := strings.ToLower(r.PathValue("name"))
		if m.db == nil || json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&in) != nil ||
			in.Lat == nil || in.Lon == nil || *in.Lat < -90 || *in.Lat > 90 || *in.Lon < -180 || *in.Lon > 180 || len(name) > 100 {
			fail(w, http.StatusBadRequest, "lokasi tidak valid")
			return
		}
		_, err := m.db.ExecContext(r.Context(), `INSERT INTO places VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET lat=excluded.lat, lon=excluded.lon`, name, *in.Lat, *in.Lon)
		done(w, err)
	})
	mux.HandleFunc("DELETE /api/m/devices/places/{name}", func(w http.ResponseWriter, r *http.Request) {
		if m.db == nil {
			fail(w, http.StatusBadRequest, "lokasi tidak tersedia")
			return
		}
		_, err := m.db.ExecContext(r.Context(), `DELETE FROM places WHERE name = ?`, strings.ToLower(r.PathValue("name")))
		done(w, err)
	})
}

// Samples feeds the Hub charts. Stale metrics are already nil in the view.
func (m *Module) Samples(ctx context.Context, src module.Sources) (map[string]float64, error) {
	v, err := m.view(ctx, src)
	if err != nil {
		return nil, err
	}
	out := map[string]float64{}
	online, known := 0, false
	for _, n := range v.Nodes {
		if n.Online != nil {
			known = true
			if *n.Online {
				online++
			}
		}
		if n.DiskPct != nil {
			out["disk:"+n.Name] = *n.DiskPct
		}
		if n.MemPct != nil {
			out["mem:"+n.Name] = *n.MemPct
		}
	}
	if known {
		out["devices.online"] = float64(online)
	}
	return out, nil
}

// Seed places the sample devices and draws a day of sample history.
func (m *Module) Seed(ctx context.Context, record func(context.Context, time.Time, map[string]float64) error) error {
	if !m.demo || m.db == nil {
		return nil
	}
	for name, at := range map[string][2]float64{"vps-sg": {1.35, 103.8}, "tokyo": {35.7, 139.7}, "germany": {50.1, 8.7},
		"us-sandbox": {39, -77}, "macbook": {-6.2, 106.8}, "windows": {-6.2, 106.8}} {
		if _, err := m.db.ExecContext(ctx, `INSERT OR IGNORE INTO places VALUES (?,?,?)`, name, at[0], at[1]); err != nil {
			return err
		}
	}
	for i := 144; i > 0; i-- {
		f := float64(144-i) / 144
		wave := float64((i*37)%11) / 10
		if err := record(ctx, time.Now().Add(-time.Duration(i)*10*time.Minute), map[string]float64{
			"disk:vps-sg": 85 + 6*f, "mem:vps-sg": 55 + 6*f + 3*wave, "disk:macbook": 62 + f, "devices.online": 4 + float64((i/40)%2),
			"attention.open": 3 + float64(i%48/16), "hosts.up": 2, "github.alerts": 2,
		}); err != nil {
			return err
		}
	}
	return nil
}
