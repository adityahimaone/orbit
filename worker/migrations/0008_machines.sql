-- One statement per line: the test harness splits on line ends.
-- Computers that connect out to Orbit and share MCP servers. Only the public half of the key is stored. `offers` is what the computer said it shares; `signed_at` (milliseconds) makes every signature work once.
CREATE TABLE machines (id TEXT PRIMARY KEY, name TEXT NOT NULL, public_key TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 1, version TEXT NOT NULL DEFAULT '', offers TEXT NOT NULL DEFAULT '[]', signed_at INTEGER NOT NULL DEFAULT 0, seen_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
