-- Hardware that a computer running orbit-link says about itself, by host name.
CREATE TABLE device_specs (name TEXT PRIMARY KEY, data TEXT NOT NULL, seen_at INTEGER NOT NULL) WITHOUT ROWID;
-- Pings from the VPS to each device: one row a minute for two days, then one row an hour for 90 days.
CREATE TABLE net_minutes (at INTEGER PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE net_hours (at INTEGER PRIMARY KEY, data TEXT NOT NULL);
