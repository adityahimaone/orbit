-- One statement per line: the test harness splits on line ends.
-- What the owner said about a database, and the daily numbers of those Orbit reads itself.
CREATE TABLE databases (id TEXT PRIMARY KEY, provider TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', meta TEXT NOT NULL DEFAULT '{}', apps TEXT NOT NULL DEFAULT '[]', hidden INTEGER NOT NULL DEFAULT 0, synced_at INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '');
CREATE TABLE database_days (db TEXT NOT NULL, day TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (db, day));
