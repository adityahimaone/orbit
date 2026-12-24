-- One statement per line: the test harness splits on line ends.
-- Agents that may use the hub. The token is stored as a hash; `connections` lists the servers it may see.
CREATE TABLE agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, connections TEXT NOT NULL DEFAULT '[]', enabled INTEGER NOT NULL DEFAULT 1, expires_at INTEGER, used_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
-- One row per call, kept 30 days. Arguments and results are never stored.
CREATE TABLE tool_calls (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, agent TEXT NOT NULL, connection TEXT NOT NULL, tool TEXT NOT NULL, outcome TEXT NOT NULL, ms INTEGER NOT NULL, bytes INTEGER NOT NULL);
CREATE INDEX tool_calls_at ON tool_calls(at);
