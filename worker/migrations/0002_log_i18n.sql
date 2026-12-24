-- One statement per line: the test harness splits on line ends.
CREATE TABLE events (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, module TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', actor TEXT NOT NULL, action TEXT NOT NULL, level TEXT NOT NULL, status TEXT NOT NULL, target TEXT NOT NULL DEFAULT '', params TEXT NOT NULL DEFAULT '{}');
CREATE INDEX events_at ON events(at);
CREATE TABLE prefs (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- attention.title now holds a message code and params its values; the browser translates.
ALTER TABLE attention ADD COLUMN params TEXT NOT NULL DEFAULT '{}';
ALTER TABLE source_state ADD COLUMN logged_at INTEGER NOT NULL DEFAULT 0;
INSERT INTO events (at, kind, module, actor, action, level, status, target, params) SELECT first_seen, 'attention', module, 'system', 'attention.opened', CASE severity WHEN 'danger' THEN 'error' ELSE 'warn' END, CASE WHEN resolved_at > 0 THEN 'resolved' ELSE 'open' END, title, '{}' FROM attention;
-- Credentials of this deployment that expire, so they raise attention in time.
-- Fixed high ids: an imported database (deploy/export_d1.py) keeps its own ids from 1 up.
INSERT INTO renewals (id, name, due, cycle, amount) SELECT 900001, 'Access service token (orbit-agent)', '2027-12-24', 'yearly', '' WHERE NOT EXISTS (SELECT 1 FROM renewals WHERE due = '2027-12-24' AND lower(name) LIKE '%service token%');
INSERT INTO renewals (id, name, due, cycle, amount) SELECT 900002, 'GitHub token (Orbit, read only)', '2027-12-24', 'yearly', '' WHERE NOT EXISTS (SELECT 1 FROM renewals WHERE due = '2027-12-24' AND (lower(name) LIKE '%github%' OR lower(name) LIKE '%pat%'));
