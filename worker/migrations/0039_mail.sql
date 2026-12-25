-- One statement per line: the test harness splits on line ends.
-- A mailbox is a Gmail connection of the hub plus what the owner said about it.
CREATE TABLE mail_accounts (connection TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('personal','work')), jev INTEGER NOT NULL DEFAULT 0, synced_at INTEGER NOT NULL DEFAULT 0, tried_at INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', added_at INTEGER NOT NULL);
-- Sender, subject and (personal only) snippet are in `secret`, encrypted. Bodies are never stored.
CREATE TABLE mails (account TEXT NOT NULL, thread TEXT NOT NULL, at INTEGER NOT NULL, secret TEXT NOT NULL, nonce TEXT NOT NULL, key_id TEXT NOT NULL, sender_hash TEXT NOT NULL, unread INTEGER NOT NULL, category TEXT NOT NULL, level TEXT NOT NULL, reason TEXT NOT NULL, confidence REAL, review INTEGER NOT NULL DEFAULT 0, manual INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (account, thread));
CREATE INDEX mails_at ON mails(at);
CREATE TABLE mail_rules (id INTEGER PRIMARY KEY, field TEXT NOT NULL, op TEXT NOT NULL, value TEXT NOT NULL, category TEXT NOT NULL, level TEXT NOT NULL, hits INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
