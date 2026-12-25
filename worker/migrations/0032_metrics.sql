-- The newest readings that each computer running orbit-link sent, one row per computer.
CREATE TABLE device_metrics (machine TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
