-- Counts from Bitwarden, one row per check, and links to items. No password, name or user name has a place here.
CREATE TABLE vault_checks (at INTEGER PRIMARY KEY, total INTEGER NOT NULL, reused INTEGER NOT NULL, weak INTEGER NOT NULL, old INTEGER NOT NULL, no_totp INTEGER NOT NULL, plain_http INTEGER NOT NULL, leaked INTEGER);
ALTER TABLE renewals ADD COLUMN vault_url TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN vault_url TEXT NOT NULL DEFAULT '';
