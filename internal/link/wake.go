package link

import (
	"context"
	"time"
)

// Timers stand still while a computer sleeps, but the clock on the wall goes on. So a wait of one
// minute that began before the lid was closed would still be running long after it was opened.

const (
	wakeLook = 2 * time.Second  // how often a wait looks for a sleep
	sleepGap = 10 * time.Second // more than a correction of the clock
)

// slept tells whether the computer slept since start, which must come from time.Now.
var slept = func(start time.Time) bool {
	now := time.Now()
	// Round(0) drops the monotonic reading, so the first difference is by the wall clock.
	return now.Round(0).Sub(start.Round(0))-now.Sub(start) > sleepGap
}

// pause waits for d or until ctx ends. It returns true, and at once, when the computer slept.
func pause(ctx context.Context, d time.Duration) bool {
	start := time.Now()
	end := time.After(d)
	look := time.NewTicker(wakeLook)
	defer look.Stop()
	for {
		select {
		case <-ctx.Done():
			return false
		case <-end:
			return slept(start)
		case <-look.C:
			if slept(start) {
				return true
			}
		}
	}
}
