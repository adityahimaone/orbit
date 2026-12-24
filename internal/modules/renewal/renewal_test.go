package renewal

import (
	"testing"
	"time"
)

func TestNext(t *testing.T) {
	for _, c := range [][3]string{{"2027-01-31", "monthly", "2027-02-28"}, {"2027-12-15", "monthly", "2028-01-15"}, {"2028-02-29", "yearly", "2029-02-28"}} {
		if got, ok := next(c[0], c[1]); !ok || got != c[2] {
			t.Fatal(c, got)
		}
	}
	if _, ok := next("2027-01-01", "once"); ok {
		t.Fatal("once must not renew")
	}
	if d := daysUntil("2026-12-27", time.Date(2026, 12, 24, 23, 0, 0, 0, time.UTC)); d != 3 {
		t.Fatal(d)
	}
}
