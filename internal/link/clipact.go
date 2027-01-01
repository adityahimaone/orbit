package link

import (
	"bufio"
	"encoding/json"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

// Pinning a clip and putting it back on the clipboard go through GlazeClip itself, over the local
// control it offers when its owner switched that on (GlazeClip ADR-044). It writes the port and a
// token of the day to control.json next to history.db. Nothing is ever typed or pasted for the owner.

var (
	errControlOff = &Error{Code: "clip_control_off", Message: "GlazeClip does not let other apps change clips on this computer"}
	errClipGone   = &Error{Code: "clip_gone", Message: "the clip is no longer in GlazeClip"}
	errClipFailed = &Error{Code: "clip_failed", Message: "GlazeClip did not do it"}
)

// ClipAct asks GlazeClip to "pin" (or unpin) or "copy" one clip.
func ClipAct(cfg *ClipboardConfig, do, id string, pinned bool) error {
	if cfg == nil {
		return errClipsOff
	}
	if (do != "pin" && do != "copy") || id == "" || len(id) > 200 {
		return errClipFailed
	}
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(cfg.path()), "control.json"))
	var at struct {
		Port  int    `json:"port"`
		Token string `json:"token"`
	}
	if err != nil || json.Unmarshal(raw, &at) != nil || at.Port < 1 || at.Token == "" {
		return errControlOff
	}
	conn, err := net.DialTimeout("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(at.Port)), 2*time.Second)
	if err != nil {
		return errControlOff
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(6 * time.Second))
	ask := map[string]any{"token": at.Token, "op": do, "id": id}
	if do == "pin" {
		ask["pinned"] = pinned
	}
	if err := json.NewEncoder(conn).Encode(ask); err != nil {
		return errClipFailed
	}
	line, err := bufio.NewReader(io.LimitReader(conn, 4096)).ReadBytes('\n')
	var answer struct {
		OK    bool   `json:"ok"`
		Error string `json:"error"`
	}
	if err != nil || json.Unmarshal(line, &answer) != nil {
		return errClipFailed
	}
	switch {
	case answer.OK:
		return nil
	case answer.Error == "off", answer.Error == "unauthorized":
		return errControlOff
	case answer.Error == "not_found":
		return errClipGone
	}
	return errClipFailed
}
