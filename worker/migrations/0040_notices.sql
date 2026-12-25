-- One statement per line: the test harness splits on line ends.
-- Things that happened, for the bell. What is wrong right now stays in `attention`.
CREATE TABLE notices (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, category TEXT NOT NULL, module TEXT NOT NULL, level TEXT NOT NULL, code TEXT NOT NULL, params TEXT NOT NULL DEFAULT '{}', key TEXT NOT NULL UNIQUE, times INTEGER NOT NULL DEFAULT 1, href TEXT NOT NULL DEFAULT '/', read_at INTEGER);
CREATE INDEX notices_at ON notices(at);
CREATE TABLE notice_mutes (module TEXT NOT NULL, code TEXT NOT NULL, PRIMARY KEY (module, code)) WITHOUT ROWID;
