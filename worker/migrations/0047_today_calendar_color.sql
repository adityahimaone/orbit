-- One statement per line: the test harness splits on line ends.
-- Colour slot (0..5) chosen for each connected calendar account on the Today page.
CREATE TABLE today_calendar_color (connection TEXT PRIMARY KEY, color INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
