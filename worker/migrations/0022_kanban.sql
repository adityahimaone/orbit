-- Kanban boards. A card's history goes with the card; that it was deleted stays in the audit log.
CREATE TABLE boards (id TEXT PRIMARY KEY, name TEXT NOT NULL, emoji TEXT NOT NULL DEFAULT '', archived_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE cards (id TEXT PRIMARY KEY, board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE, parent_id TEXT REFERENCES cards(id) ON DELETE SET NULL, pos REAL NOT NULL, title TEXT NOT NULL, prompt TEXT NOT NULL DEFAULT '', acceptance TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'managed', priority INTEGER NOT NULL DEFAULT 0, due TEXT NOT NULL DEFAULT '', labels TEXT NOT NULL DEFAULT '[]', version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX cards_column ON cards (board_id, status, pos);
CREATE INDEX cards_parent ON cards (parent_id);
CREATE TABLE card_deps (card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, needs_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, PRIMARY KEY (card_id, needs_id)) WITHOUT ROWID;
CREATE INDEX card_deps_needs ON card_deps (needs_id);
CREATE TABLE card_comments (id INTEGER PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, author TEXT NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX card_comments_card ON card_comments (card_id);
CREATE TABLE card_events (id INTEGER PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, actor TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', at INTEGER NOT NULL);
CREATE INDEX card_events_card ON card_events (card_id, id);
