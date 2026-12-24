-- Where a token goes: '' is the usual Authorization header, 'header:Name' another header, 'query:name' the address.
ALTER TABLE connections ADD COLUMN place TEXT NOT NULL DEFAULT '';
-- Rules for many tools at once, such as linear/* or */delete_*.
CREATE TABLE tool_rules (pattern TEXT PRIMARY KEY, policy TEXT NOT NULL, created_at INTEGER NOT NULL) WITHOUT ROWID;
-- The version a tool had when it was first read. A rule that allows new tools only covers that version.
ALTER TABLE tools ADD COLUMN seen TEXT NOT NULL DEFAULT '';
UPDATE tools SET seen = hash;
-- Patterns an agent is limited to (empty: every tool of its servers), and whether it gets the tools themselves instead of search and call.
ALTER TABLE agents ADD COLUMN only_tools TEXT NOT NULL DEFAULT '[]';
ALTER TABLE agents ADD COLUMN direct INTEGER NOT NULL DEFAULT 0;
