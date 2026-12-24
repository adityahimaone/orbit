-- Only values that differ from the default in the code. unused_at: when the definition went away.
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, unused_at INTEGER) WITHOUT ROWID;
-- When a visible tab last showed itself, for the lock after leaving the tab.
ALTER TABLE sessions ADD COLUMN visible_at INTEGER NOT NULL DEFAULT 0;
