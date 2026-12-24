-- The T3 Code projects the owner lets Orbit see. Nothing of any other project is stored.
CREATE TABLE t3_projects (connection TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, PRIMARY KEY (connection, id)) WITHOUT ROWID;
