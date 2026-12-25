-- The other files of a skill, and whole skills that a computer sent and the owner has not answered yet.
CREATE TABLE skill_files (skill TEXT NOT NULL, path TEXT NOT NULL, text TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (skill, path)) WITHOUT ROWID;
CREATE TABLE skill_imports (name TEXT PRIMARY KEY, data TEXT NOT NULL, hash TEXT NOT NULL, sender TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
