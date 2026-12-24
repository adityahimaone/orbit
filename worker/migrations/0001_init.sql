-- One statement per line: the test harness splits on line ends.
CREATE TABLE credentials (id TEXT PRIMARY KEY, public_key TEXT NOT NULL, counter INTEGER NOT NULL, transports TEXT NOT NULL DEFAULT '[]', label TEXT NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, agent TEXT NOT NULL DEFAULT '');
CREATE TABLE bootstrap (code_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
CREATE TABLE ceremonies (id TEXT PRIMARY KEY, kind TEXT NOT NULL, challenge TEXT NOT NULL, code_hash TEXT NOT NULL DEFAULT '', expires_at INTEGER NOT NULL);
CREATE TABLE limits (bucket TEXT PRIMARY KEY, since INTEGER NOT NULL, n INTEGER NOT NULL);
CREATE TABLE pin (id INTEGER PRIMARY KEY CHECK (id = 1), hash TEXT NOT NULL, salt TEXT NOT NULL, failed_count INTEGER NOT NULL DEFAULT 0, changed_at INTEGER NOT NULL);
CREATE TABLE modules (id TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
CREATE TABLE source_state (source TEXT PRIMARY KEY, payload TEXT, ok_at INTEGER, tried_at INTEGER NOT NULL, error TEXT NOT NULL DEFAULT '');
CREATE TABLE renewals (id INTEGER PRIMARY KEY, name TEXT NOT NULL, due TEXT NOT NULL, cycle TEXT NOT NULL, amount TEXT NOT NULL);
-- One row per 10-minute slot holding {"key": value}: D1 bills rows read, and a week is only 1008 rows this way.
CREATE TABLE history (at INTEGER PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE places (name TEXT PRIMARY KEY, lat REAL NOT NULL, lon REAL NOT NULL);
CREATE TABLE attention (key TEXT PRIMARY KEY, module TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL, first_seen INTEGER NOT NULL, resolved_at INTEGER, snoozed_until INTEGER);
CREATE TABLE agent_tokens (id TEXT PRIMARY KEY, label TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, used_at INTEGER NOT NULL DEFAULT 0, revoked_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE audit (seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;
