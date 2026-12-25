-- Which commit each deploy put live. Older code that comes back finds a newer row and can say so.
CREATE TABLE deploys (sha TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID;
