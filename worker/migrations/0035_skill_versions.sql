-- Texts of skill files by checksum, so that an update sends and keeps only what changed.
CREATE TABLE skill_texts (hash TEXT PRIMARY KEY, text TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
-- The files of a skill that waits. "version" is the hash of the import, so that an approval can not pick up files that came later.
CREATE TABLE skill_sent (name TEXT NOT NULL, version TEXT NOT NULL, path TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (name, version, path)) WITHOUT ROWID;
-- What an approval or an edit replaced.
CREATE TABLE skill_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, at INTEGER NOT NULL, description TEXT NOT NULL, body TEXT NOT NULL, source TEXT NOT NULL, mark TEXT NOT NULL);
CREATE TABLE skill_version_files (version INTEGER NOT NULL, path TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (version, path)) WITHOUT ROWID;
CREATE INDEX skill_versions_name ON skill_versions (name);
CREATE INDEX skill_files_hash ON skill_files (hash);
-- "mark" is the checksum of the folder as the computer sent it, "refused" the last one that the owner did not want.
ALTER TABLE skills ADD COLUMN mark TEXT NOT NULL DEFAULT '';
ALTER TABLE skills ADD COLUMN refused TEXT NOT NULL DEFAULT '';
