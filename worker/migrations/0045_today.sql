-- One statement per line: the test harness splits on line ends.
-- What the owner decided on the Today page. `words` keeps what is needed to name the item later, without mail subjects.
CREATE TABLE today_marks (id INTEGER PRIMARY KEY, day TEXT NOT NULL, key TEXT NOT NULL, action TEXT NOT NULL, pattern TEXT NOT NULL DEFAULT '', words TEXT NOT NULL DEFAULT '{}', until INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
CREATE UNIQUE INDEX today_marks_one ON today_marks (day, key, action);
CREATE INDEX today_marks_at ON today_marks (at);
-- Rules the owner approved (or turned down, state 'no') after Orbit noticed a habit.
CREATE TABLE today_rules (id INTEGER PRIMARY KEY, pattern TEXT NOT NULL UNIQUE, effect TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'on', words TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
-- The one calendar connection of the MCP hub that Today reads.
CREATE TABLE today_calendar (connection TEXT PRIMARY KEY, added_at INTEGER NOT NULL) WITHOUT ROWID;
