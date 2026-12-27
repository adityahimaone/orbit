-- Skills the owner picked for a card. Their text goes along with its first run.
ALTER TABLE cards ADD skills TEXT NOT NULL DEFAULT '[]';
-- What a new task in a workspace starts from. A preference only: link.json still decides what is allowed.
CREATE TABLE workspace_prefs (machine TEXT NOT NULL, workspace TEXT NOT NULL, harness TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', effort TEXT NOT NULL DEFAULT '', PRIMARY KEY (machine, workspace)) WITHOUT ROWID;
