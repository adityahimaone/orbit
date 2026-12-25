-- Context and memory. The files stay in the Obsidian vault; the cached copy is in source_state.
CREATE TABLE context_source (id INTEGER PRIMARY KEY CHECK (id = 1), connection TEXT NOT NULL, folder TEXT NOT NULL);
CREATE TABLE context_proposals (id TEXT PRIMARY KEY, agent TEXT NOT NULL, kind TEXT NOT NULL, project TEXT NOT NULL, text TEXT NOT NULL, replaces TEXT NOT NULL, old_text TEXT NOT NULL, reason TEXT NOT NULL, caution INTEGER NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL, decided_at INTEGER NOT NULL DEFAULT 0, written_at INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
CREATE INDEX context_proposals_state ON context_proposals (state, created_at);
