package link

import (
	"context"
	"testing"
	"time"
)

func TestPause(t *testing.T) {
	real := slept
	defer func() { slept = real }()

	if real(time.Now()) {
		t.Fatal("no sleep since now")
	}
	// A time without a monotonic reading is compared by the wall clock both times.
	if real(time.Now().Add(-time.Hour).Round(0)) {
		t.Fatal("an old time alone is not a sleep")
	}

	slept = func(time.Time) bool { return false }
	if pause(context.Background(), 10*time.Millisecond) {
		t.Fatal("woke without a sleep")
	}

	slept = func(time.Time) bool { return true }
	start := time.Now()
	if !pause(context.Background(), time.Minute) || time.Since(start) > 2*wakeLook {
		t.Fatal("a sleep must end the wait early")
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if pause(ctx, time.Minute) {
		t.Fatal("an ended context is not a wake")
	}
}
