-- One statement per line: the test harness splits on line ends.
-- Problems that were sent to Telegram and have not been reported as resolved yet.
CREATE TABLE alerts (key TEXT PRIMARY KEY, module TEXT NOT NULL, severity TEXT NOT NULL, code TEXT NOT NULL, params TEXT NOT NULL, opened_at INTEGER NOT NULL);
-- One row. Hours are in WIB. The bot token and chat are Worker secrets, never stored here.
CREATE TABLE alert_config (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL DEFAULT 1, quiet INTEGER NOT NULL DEFAULT 1, quiet_from INTEGER NOT NULL DEFAULT 22, quiet_to INTEGER NOT NULL DEFAULT 7, sent_at INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '');
INSERT INTO alert_config (id) VALUES (1);
