-- Day totals pushed by orbit-gateway: names and counts, never a key, a prompt or an answer.
-- A day is replaced, not added to. The newest snapshot is in source_state.
CREATE TABLE gateway_days (day TEXT NOT NULL, agent_key TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, requests INTEGER NOT NULL, errors INTEGER NOT NULL, tokens_in INTEGER NOT NULL, tokens_out INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_write INTEGER NOT NULL, cost_usd REAL NOT NULL, unpriced INTEGER NOT NULL, PRIMARY KEY (day, agent_key, provider, model)) WITHOUT ROWID;
