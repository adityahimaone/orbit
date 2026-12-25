-- One statement per line: the test harness splits on line ends.
-- Security Center. A finding keeps where a problem is, never a secret value.
CREATE TABLE sec_findings (fp TEXT PRIMARY KEY, check_id TEXT NOT NULL, target_kind TEXT NOT NULL, target TEXT NOT NULL, kind TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL, location TEXT NOT NULL DEFAULT '', fix TEXT NOT NULL DEFAULT '', advisory TEXT NOT NULL DEFAULT '', cve TEXT NOT NULL DEFAULT '', package TEXT NOT NULL DEFAULT '', port INTEGER NOT NULL DEFAULT 0, epss REAL, kev INTEGER NOT NULL DEFAULT 0, scope TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'open', first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, resolved_at INTEGER, jev_tier TEXT NOT NULL DEFAULT '', jev_at INTEGER NOT NULL DEFAULT 0, card_id TEXT NOT NULL DEFAULT '');
CREATE INDEX sec_findings_scan ON sec_findings (check_id, target);
CREATE INDEX sec_findings_state ON sec_findings (state);
-- What was checked, when it last worked, and how old that may get before the answer is "unknown".
CREATE TABLE sec_coverage (check_id TEXT NOT NULL, target TEXT NOT NULL, ok_at INTEGER NOT NULL DEFAULT 0, tried_at INTEGER NOT NULL, error TEXT NOT NULL DEFAULT '', tool TEXT NOT NULL DEFAULT '', max_age INTEGER NOT NULL, PRIMARY KEY (check_id, target)) WITHOUT ROWID;
CREATE TABLE sec_mutes (fp TEXT PRIMARY KEY, reason TEXT NOT NULL, until INTEGER NOT NULL, created_at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE sec_targets (name TEXT PRIMARY KEY, exposure TEXT NOT NULL) WITHOUT ROWID;
-- One row per target, so that a scan writes one row however many packages it has.
CREATE TABLE sec_inventory (target TEXT PRIMARY KEY, data TEXT NOT NULL, seen_at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE sec_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE sec_days (day TEXT PRIMARY KEY, now INTEGER NOT NULL, week INTEGER NOT NULL, later INTEGER NOT NULL) WITHOUT ROWID;
-- Where a secret lives, for the playbooks. Names and places only, never values.
CREATE TABLE sec_secrets (id INTEGER PRIMARY KEY, name TEXT NOT NULL, place TEXT NOT NULL, exposed_at INTEGER NOT NULL DEFAULT 0, rotated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE sec_steps (playbook TEXT NOT NULL, step TEXT NOT NULL, done_at INTEGER NOT NULL, PRIMARY KEY (playbook, step)) WITHOUT ROWID;
-- Decoy tokens: Orbit never uses them, so anything that presents one is not Orbit.
CREATE TABLE sec_tripwires (token_hash TEXT PRIMARY KEY, label TEXT NOT NULL, created_at INTEGER NOT NULL, hit_at INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
ALTER TABLE machines ADD COLUMN scan TEXT NOT NULL DEFAULT '';
