// Package store owns the SQLite database.
package store

import (
	"database/sql"
	"net/url"
	"os"
	"strings"

	_ "modernc.org/sqlite"
)

const schema = `
CREATE TABLE IF NOT EXISTS credentials (id BLOB PRIMARY KEY, data BLOB NOT NULL, label TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS bootstrap (code_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS pin (id INTEGER PRIMARY KEY CHECK (id = 1), hash BLOB NOT NULL, salt BLOB NOT NULL, failed_count INTEGER NOT NULL DEFAULT 0, changed_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS modules (id TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS source_state (source TEXT PRIMARY KEY, payload BLOB, ok_at INTEGER, tried_at INTEGER NOT NULL, error TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS renewals (id INTEGER PRIMARY KEY, name TEXT NOT NULL, due TEXT NOT NULL, cycle TEXT NOT NULL, amount TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS history (key TEXT NOT NULL, at INTEGER NOT NULL, value REAL NOT NULL, PRIMARY KEY (key, at));
CREATE TABLE IF NOT EXISTS places (name TEXT PRIMARY KEY, lat REAL NOT NULL, lon REAL NOT NULL);
CREATE TABLE IF NOT EXISTS attention (key TEXT PRIMARY KEY, module TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL, first_seen INTEGER NOT NULL, resolved_at INTEGER, snoozed_until INTEGER);
CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;
`

// Open creates the database (mode 0600) and applies the schema.
func Open(path string) (*sql.DB, error) {
	f, err := os.OpenFile(path, os.O_CREATE, 0o600)
	if err != nil {
		return nil, err
	}
	f.Close()
	q := url.Values{"_pragma": {"journal_mode(WAL)", "busy_timeout(5000)", "foreign_keys(1)"}, "_txlock": {"immediate"}}
	db, err := sql.Open("sqlite", "file:"+path+"?"+q.Encode())
	if err != nil {
		return nil, err
	}
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, err
	}
	for _, c := range [][2]string{{"sessions", "agent TEXT NOT NULL DEFAULT ''"}, {"credentials", "used_at INTEGER NOT NULL DEFAULT 0"}} {
		if err := addColumn(db, c[0], c[1]); err != nil {
			db.Close()
			return nil, err
		}
	}
	return db, nil
}

// addColumn upgrades databases made by an earlier version.
func addColumn(db *sql.DB, table, column string) error {
	name, _, _ := strings.Cut(column, " ")
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info(?) WHERE name = ?`, table, name).Scan(&n); err != nil || n > 0 {
		return err
	}
	_, err := db.Exec("ALTER TABLE " + table + " ADD COLUMN " + column)
	return err
}
