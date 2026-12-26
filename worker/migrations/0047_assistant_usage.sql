-- What the coding assistants on each computer used, as that computer last reported it. One row
-- per agent token, so that a Mac and a PC do not replace each other's numbers.
CREATE TABLE ai_hosts (token_id TEXT PRIMARY KEY, at INTEGER NOT NULL, payload TEXT NOT NULL) WITHOUT ROWID;
