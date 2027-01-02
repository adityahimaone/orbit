-- Tests of a gateway provider that the owner asked for, and what the gateway found: names, prices and results, never a key.
CREATE TABLE IF NOT EXISTS gateway_checks (provider TEXT PRIMARY KEY, asked_at INTEGER NOT NULL, result TEXT);
-- The gateway asks every few seconds, so finding nothing has to read nothing.
CREATE INDEX IF NOT EXISTS gateway_checks_open ON gateway_checks (asked_at) WHERE result IS NULL;
