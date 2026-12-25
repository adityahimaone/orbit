-- One statement per line: the test harness splits on line ends.
-- Outside services that Orbit has stopped calling, or that failed lately. A healthy one has no row.
CREATE TABLE upstreams (id TEXT PRIMARY KEY, cut INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0, level INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL DEFAULT '', since INTEGER NOT NULL DEFAULT 0, retry_at INTEGER, by_owner INTEGER NOT NULL DEFAULT 0);
