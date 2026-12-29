-- Companies and what is plugged into each. The work items themselves are in office_data, which backups leave empty.
CREATE TABLE office_companies (id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE office_plugins (company INTEGER NOT NULL, kind TEXT NOT NULL, link TEXT NOT NULL DEFAULT '', ok_at INTEGER, tried_at INTEGER, error TEXT NOT NULL DEFAULT '', more INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (company, kind));
CREATE TABLE office_data (company INTEGER NOT NULL, kind TEXT NOT NULL, items TEXT NOT NULL, PRIMARY KEY (company, kind));
