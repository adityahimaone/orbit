-- What a run leaves to decide: the branch with its changes, a question for the owner, and the files of a card that go along.
ALTER TABLE runs ADD branch TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD question TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD approved_at INTEGER NOT NULL DEFAULT 0;
CREATE TABLE card_files (id INTEGER PRIMARY KEY, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, name TEXT NOT NULL, size INTEGER NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX card_files_card ON card_files (card_id);
