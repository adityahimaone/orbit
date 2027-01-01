package link

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"testing"
)

func TestClipAct(t *testing.T) {
	dir := t.TempDir()
	cfg := &ClipboardConfig{Database: filepath.Join(dir, "history.db")}
	if err := ClipAct(nil, "copy", "a", false); err != errClipsOff {
		t.Fatal(err)
	}
	if err := ClipAct(cfg, "copy", "a", false); err != errControlOff {
		t.Fatal("no control.json:", err)
	}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	asked := make(chan map[string]any, 4)
	answers := []string{`{"ok":true}`, `{"error":"not_found"}`}
	go func() {
		for _, a := range answers {
			c, err := l.Accept()
			if err != nil {
				return
			}
			line, _ := bufio.NewReader(c).ReadBytes('\n')
			var m map[string]any
			_ = json.Unmarshal(line, &m)
			asked <- m
			fmt.Fprintln(c, a)
			c.Close()
		}
	}()
	file := fmt.Sprintf(`{"port":%d,"token":"t0"}`, l.Addr().(*net.TCPAddr).Port)
	if err := os.WriteFile(filepath.Join(dir, "control.json"), []byte(file), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := ClipAct(cfg, "delete", "a", false); err != errClipFailed {
		t.Fatal("an unknown action went out:", err)
	}
	if err := ClipAct(cfg, "pin", "c1", false); err != nil {
		t.Fatal(err)
	}
	if m := <-asked; m["token"] != "t0" || m["op"] != "pin" || m["id"] != "c1" || m["pinned"] != false {
		t.Fatal(m)
	}
	if err := ClipAct(cfg, "copy", "c2", false); err != errClipGone {
		t.Fatal(err)
	}
}
