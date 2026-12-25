-- One statement per line: the test harness splits on line ends.
-- Every copy of a D1 database into its own new Turso database.
CREATE TABLE backup_runs (id INTEGER PRIMARY KEY, source TEXT NOT NULL, source_name TEXT NOT NULL, target TEXT NOT NULL, how TEXT NOT NULL, status TEXT NOT NULL, started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, finished_at INTEGER, tables INTEGER NOT NULL DEFAULT 0, rows INTEGER NOT NULL DEFAULT 0, bytes INTEGER, error TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '{}', checked_at INTEGER, check_ok INTEGER);
CREATE INDEX backup_runs_source ON backup_runs (source, started_at);
CREATE TABLE backup_plans (source TEXT PRIMARY KEY, next_at INTEGER NOT NULL);
