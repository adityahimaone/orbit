-- One statement per line: the test harness splits on line ends.
-- Accounts that sign in through the other service. `secret` then holds the access and refresh token together, encrypted; `oauth` says where they came from and is not secret.
ALTER TABLE connections ADD COLUMN app TEXT NOT NULL DEFAULT '';
ALTER TABLE connections ADD COLUMN oauth TEXT;
ALTER TABLE connections ADD COLUMN token_until INTEGER;
ALTER TABLE connections ADD COLUMN refreshing_at INTEGER NOT NULL DEFAULT 0;
-- Orbit's own registration with each sign-in service: made automatically, or entered by the owner.
CREATE TABLE oauth_clients (issuer TEXT PRIMARY KEY, client_id TEXT NOT NULL, method TEXT NOT NULL, source TEXT NOT NULL, redirect_uri TEXT NOT NULL, secret TEXT, nonce TEXT, key_id TEXT, until INTEGER, created_at INTEGER NOT NULL);
-- A sign-in that is under way. `state` is a hash, the row works once and for ten minutes.
CREATE TABLE oauth_flows (state TEXT PRIMARY KEY, connection TEXT NOT NULL, data TEXT NOT NULL, secret TEXT NOT NULL, nonce TEXT NOT NULL, key_id TEXT NOT NULL, created_at INTEGER NOT NULL);
