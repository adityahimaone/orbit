-- APIs that do not speak MCP: the operations the owner picked, each offered as one tool.
ALTER TABLE connections ADD COLUMN kind TEXT NOT NULL DEFAULT '';
CREATE TABLE apis (connection TEXT PRIMARY KEY, operations TEXT NOT NULL) WITHOUT ROWID;
