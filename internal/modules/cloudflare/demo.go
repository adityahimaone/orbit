package cloudflare

import (
	"context"
	"time"
)

func demoAccount(context.Context) (any, time.Time, error) {
	now := time.Now().UTC().Format(time.RFC3339)
	return Account{Zones: []Zone{{"example.com", "active"}}, Hostnames: []string{"app.example.com", "notes.example.com"},
		Workers: []Worker{{"portfolio", now}, {"study", now}}, Buckets: []string{"backup"}}, time.Now(), nil
}

func demoHosts(context.Context) (any, time.Time, error) {
	day := func(n int) int64 { return time.Now().Add(time.Duration(n)*24*time.Hour + time.Hour).Unix() }
	return []Host{{"app.example.com", 200, day(9)}, {"notes.example.com", 200, day(61)}}, time.Now(), nil
}
