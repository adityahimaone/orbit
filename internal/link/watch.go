package link

// A harness that says nothing for a long while is stuck: at a prompt nobody sees, on a server
// that does not answer, or in a command that never ends. It is told of, and then ended.

import (
	"context"
	"sync"
	"time"
)

// envKey names, in the context of a run, the variables its tool server needs.
type envKey struct{}

// heardKey names, in the context of a run, what to call for any output of the harness.
type heardKey struct{}

// watch ends ctx after idle without a beat. Halfway there it says that the run is quiet. While
// the harness waits for the owner's yes, or a check runs, the time does not count.
func watch(parent context.Context, idle time.Duration, say func(Event)) (ctx context.Context, stalled func() bool, beat func(Event), done func()) {
	ctx, cancel := context.WithCancel(parent)
	var mu sync.Mutex
	last, asking, warned, over := time.Now(), 0, false, false
	beat = func(e Event) {
		mu.Lock()
		defer mu.Unlock()
		last, warned = time.Now(), false
		switch e.Kind {
		case "ask", "hold":
			asking++
		case "answered":
			asking = max(0, asking-1)
		}
	}
	if idle <= 0 {
		return ctx, func() bool { return false }, beat, cancel
	}
	tick := time.NewTicker(max(idle/20, 10*time.Millisecond))
	go func() {
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
			mu.Lock()
			quiet := time.Since(last)
			warn := asking == 0 && !warned && quiet >= idle/2
			end := asking == 0 && quiet >= idle
			warned, over = warned || warn, over || end
			mu.Unlock()
			switch {
			case end:
				cancel()
				return
			case warn:
				say(Event{Kind: "note", Code: "quiet"})
			}
		}
	}()
	return ctx, func() bool { mu.Lock(); defer mu.Unlock(); return over }, beat, cancel
}
