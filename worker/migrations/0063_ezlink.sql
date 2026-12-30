-- One statement per line: the test harness splits on line ends. Both can run again.
-- An agent that is an app on a computer: it has no token, the computer signs its requests. `proof` is the read call that shows it works.
CREATE TABLE IF NOT EXISTS app_links (agent TEXT PRIMARY KEY, machine TEXT NOT NULL, app TEXT NOT NULL, proof TEXT NOT NULL, ok_at INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', error_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, UNIQUE (machine, app));
-- A signed request works once. Rows older than the clock window are removed as new ones arrive.
CREATE TABLE IF NOT EXISTS link_nonces (nonce TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID;
