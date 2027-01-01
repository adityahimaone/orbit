-- A trusted agent runs every tool without asking. The owner gives that with a passkey.
ALTER TABLE agents ADD COLUMN trusted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agents ADD COLUMN confirm_destructive INTEGER NOT NULL DEFAULT 0;
-- What was dealt with on one computer, so that the others stop mentioning it.
CREATE TABLE IF NOT EXISTS desk_acks (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS desk_acks_at ON desk_acks(at);
-- Messages for the desktop app, shown once on each computer they are for. Empty machine: all.
CREATE TABLE IF NOT EXISTS desk_messages (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, machine TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '');
-- When somebody last worked at a computer, so that only that one rings.
ALTER TABLE machines ADD COLUMN active_at INTEGER NOT NULL DEFAULT 0;
