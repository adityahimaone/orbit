package link

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSensitive(t *testing.T) {
	for _, s := range []string{
		"123456", "123 456", "password: hunter22", "API_KEY=abcd1234", "sk-abcdefghijklmnopqrstuv", "ghp_abcdefghijklmnopqrstuvwxyz012345",
		"-----BEGIN OPENSSH PRIVATE KEY-----", "card 4111 1111 1111 1111 thanks", "Xk9#mQ2$vL", "aZ3kLm9QpR2sTv8WxY1b",
		"postgres://user:pw@db.local/app", "Authorization: Bearer abcdefghijklmnop1234",
	} {
		if !Sensitive(s) {
			t.Errorf("let through: %q", s)
		}
	}
	for _, s := range []string{
		"", "hello world", "https://github.com/adityahimaone/orbit/pull/115", "meeting at 14.00 in room 3", "~/Development/orbit/worker/src/hub.ts",
		"someone@example.com", "internationalization", "2026 was a good year", "const total = items.length",
	} {
		if Sensitive(s) {
			t.Errorf("hid: %q", s)
		}
	}
}

func TestClips(t *testing.T) {
	if _, err := Clips(nil, ""); err != errClipsOff {
		t.Fatal("shared without being switched on:", err)
	}
	file := filepath.Join(t.TempDir(), "with space #", "history.db")
	cfg := &ClipboardConfig{Database: file, Exclude: []string{"Safari"}}
	if _, err := Clips(cfg, ""); err != errNoClips {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", sqliteURL(file, "mode=rwc"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`CREATE TABLE clips (id TEXT, type TEXT, title TEXT, content TEXT, preview TEXT, source_app TEXT, byte_size INTEGER, pinned INTEGER, created_at INTEGER, deleted_at INTEGER)`); err != nil {
		t.Fatal(err)
	}
	add := func(kind, content, app string, at int64, deleted any) {
		if _, err := db.Exec(`INSERT INTO clips VALUES (hex(randomblob(4)), ?, NULL, ?, '', ?, 10, 0, ?, ?)`, kind, content, app, at, deleted); err != nil {
			t.Fatal(err)
		}
	}
	add("text", "Deploy notes for Friday", "Code", 1_800_000_000_000, nil)
	add("text", "deploy password: hunter22", "Code", 1_800_000_001_000, nil)
	add("text", "deploy from the vault app", "1Password 7", 1_800_000_002_000, nil)
	add("text", "deploy from an excluded app", "Safari", 1_800_000_003_000, nil)
	add("text", "deploy deleted", "Code", 1_800_000_004_000, 1)
	add("file", "/Users/me/secret-client/deploy.sh", "Finder", 1_800_000_005_000, nil)
	add("text", "deploy "+strings.Repeat("é", maxClipText), "Code", 1_799_000_000_000, nil)
	got, err := Clips(cfg, "DEPLOY")
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 3 || got[0].Text != "deploy.sh" || got[1].Text != "Deploy notes for Friday" || got[1].At != 1_800_000_000 || !got[2].Cut || len(got[2].Text) > maxClipText {
		t.Fatalf("%+v", got)
	}
	if none, err := Clips(cfg, "deploy saturday"); err != nil || len(none) != 0 {
		t.Fatal(none, err)
	}
}
