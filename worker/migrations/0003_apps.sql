-- One statement per line: the test harness splits on line ends.
CREATE TABLE monitors (id TEXT PRIMARY KEY, name TEXT NOT NULL, grp TEXT NOT NULL, url TEXT NOT NULL, unit TEXT, expect TEXT NOT NULL DEFAULT '{}', slow_ms INTEGER NOT NULL DEFAULT 2000, fail_after INTEGER NOT NULL DEFAULT 3, enabled INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
-- One row a minute for all monitors: {"id": [result, ms]}. Kept 48 hours.
CREATE TABLE probe_minutes (at INTEGER PRIMARY KEY, data TEXT NOT NULL);
-- One row per hour (size 3600) and per day in WIB (size 86400), again for all monitors.
CREATE TABLE uptime (size INTEGER NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (size, at)) WITHOUT ROWID;
CREATE TABLE incidents (id INTEGER PRIMARY KEY, monitor TEXT NOT NULL, state TEXT NOT NULL, cause TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', opened_at INTEGER NOT NULL, closed_at INTEGER);
CREATE INDEX incidents_monitor ON incidents(monitor, opened_at);
CREATE TABLE maintenance (id INTEGER PRIMARY KEY, monitor TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '');
-- Tokens made before this migration keep exactly what they could do.
ALTER TABLE agent_tokens ADD COLUMN scopes TEXT NOT NULL DEFAULT 'devices';
INSERT INTO monitors (id, name, grp, url, unit, expect, position, created_at) VALUES ('9router', '9Router', 'vps', 'https://9router.adityahimaone.space/api/health', 'vps-9router', '{"field":"ok","equals":"true"}', 1, unixepoch());
INSERT INTO monitors (id, name, grp, url, unit, expect, position, created_at) VALUES ('idx', 'IDX', 'vps', 'https://idx.adityahimaone.space/api/health', 'vps-idx-gateway', '{"field":"status","equals":"ok","date":"snapshot_date","days":2}', 2, unixepoch());
INSERT INTO monitors (id, name, grp, url, unit, expect, position, created_at) VALUES ('vault', 'Social Vault', 'vps', 'https://vault.adityahimaone.space/api/health', 'vps-social-vault', '{"field":"status","equals":"ok"}', 3, unixepoch());
INSERT INTO monitors (id, name, grp, url, unit, expect, position, created_at) VALUES ('studio', 'Switchyard Studio', 'vps', 'https://studio.adityahimaone.space/healthz', 'vps-switchyard-studio', '{"field":"status","equals":"ok"}', 4, unixepoch());
INSERT INTO monitors (id, name, grp, url, unit, expect, position, created_at) VALUES ('job-agent', 'Job agent', 'vps', 'https://job-agent.adityahimaone.space/health', 'vps-job-agent', '{"field":"status","equals":"ok"}', 5, unixepoch());
INSERT INTO monitors (id, name, grp, url, unit, expect, position, created_at) VALUES ('tailmon', 'Tailmon', 'vps', 'https://devices.adityahimaone.space/login', 'vps-tailmon', '{}', 6, unixepoch());
INSERT INTO monitors (id, name, grp, url, unit, expect, position, created_at) VALUES ('cpns', 'CPNS', 'cloudflare', 'https://cpns.adityahimaone.space/api/health', NULL, '{"field":"ok","equals":"true"}', 7, unixepoch());
INSERT INTO monitors (id, name, grp, url, unit, expect, position, created_at) VALUES ('portfolio', 'Portfolio', 'cloudflare', 'https://adityahimaone.space/', NULL, '{}', 8, unixepoch());
-- Paused: this hostname has no route in the VPS Caddyfile, so it would only report a known gap.
INSERT INTO monitors (id, name, grp, url, unit, expect, enabled, position, created_at) VALUES ('notes', 'Notes', 'vps', 'https://notes.adityahimaone.space/api/health', NULL, '{}', 0, 9, unixepoch());
