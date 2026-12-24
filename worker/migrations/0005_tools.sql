-- One statement per line: the test harness splits on line ends.
-- MCP servers. The credential is AES-256-GCM ciphertext; the key is a Worker secret.
CREATE TABLE connections (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, auth TEXT NOT NULL DEFAULT 'none', secret TEXT, nonce TEXT, key_id TEXT, expires_at INTEGER, enabled INTEGER NOT NULL DEFAULT 1, protocol TEXT NOT NULL DEFAULT '', server TEXT NOT NULL DEFAULT '', checked_at INTEGER NOT NULL DEFAULT 0, ok_at INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
-- `definition` is what the server says now, `approved` what the owner last accepted. A difference puts the tool back in review.
CREATE TABLE tools (connection TEXT NOT NULL, name TEXT NOT NULL, definition TEXT NOT NULL, hash TEXT NOT NULL, approved TEXT, policy TEXT NOT NULL DEFAULT 'ask', dangerous INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (connection, name)) WITHOUT ROWID;
