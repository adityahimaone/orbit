-- Runs of a coding harness on a computer, asked for through Orbit Link. The output is kept by the computer's Durable Object, only the outcome is here.
ALTER TABLE machines ADD runs TEXT NOT NULL DEFAULT '';
CREATE TABLE runs (id TEXT PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, machine TEXT NOT NULL, workspace TEXT NOT NULL, harness TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', permission TEXT NOT NULL, session TEXT NOT NULL, state TEXT NOT NULL, code TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', denied TEXT NOT NULL DEFAULT '[]', actor TEXT NOT NULL, created_at INTEGER NOT NULL, started_at INTEGER NOT NULL DEFAULT 0, ended_at INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
CREATE INDEX runs_card ON runs (card_id, created_at);
CREATE UNIQUE INDEX runs_one ON runs (card_id) WHERE state IN ('queued', 'running');
CREATE INDEX runs_machine ON runs (machine) WHERE state IN ('queued', 'running');
