-- One statement per line: the test harness splits on line ends.
-- One row per request to Jev, kept 30 days. The text that was judged is never stored.
CREATE TABLE jev_calls (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, caller TEXT NOT NULL, feature TEXT NOT NULL, model TEXT NOT NULL, questions INTEGER NOT NULL, tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0, ms INTEGER NOT NULL, outcome TEXT NOT NULL, answers TEXT NOT NULL DEFAULT '{}', confidence_min REAL);
CREATE INDEX jev_calls_at ON jev_calls(at);
-- Totals per day (WIB) and feature, kept 13 months.
CREATE TABLE jev_days (day TEXT NOT NULL, feature TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0, tokens_in INTEGER NOT NULL DEFAULT 0, low INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, feature));
