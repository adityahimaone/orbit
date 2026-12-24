-- Read-only tools that run on a schedule. The input and the last result are encrypted.
CREATE TABLE views (id TEXT PRIMARY KEY, name TEXT NOT NULL, connection TEXT NOT NULL, tool TEXT NOT NULL, every INTEGER NOT NULL, args TEXT NOT NULL, result TEXT, tried_at INTEGER NOT NULL DEFAULT 0, ok_at INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
