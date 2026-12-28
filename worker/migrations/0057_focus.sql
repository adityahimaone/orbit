-- One statement per line: the test harness splits on line ends.
-- Time the owner measured with the timer of the desktop app. `kind` is what the item had in common with others, never its title.
CREATE TABLE today_focus (key TEXT NOT NULL, started INTEGER NOT NULL, kind TEXT NOT NULL, minutes INTEGER NOT NULL, done INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (key, started)) WITHOUT ROWID;
CREATE INDEX today_focus_at ON today_focus (at);
