package agent

import (
	"os"
	"path/filepath"
	"testing"
)

func TestReadHost(t *testing.T) {
	dir := t.TempDir()
	write := func(name, body string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if readHost(dir) != nil {
		t.Fatal("made up a host from nothing")
	}
	write("stat", "cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 1 2 3 4\n")
	write("meminfo", "MemTotal:       4000 kB\nMemFree:        100 kB\nMemAvailable:   1000 kB\n")
	h := readHost(dir)
	if *h.CPUBusy != 150 || *h.CPUTotal != 1000 || *h.MemUsed != 3000*1024 || *h.MemTotal != 4000*1024 {
		t.Fatalf("%d %d %d %d", *h.CPUBusy, *h.CPUTotal, *h.MemUsed, *h.MemTotal)
	}
}
