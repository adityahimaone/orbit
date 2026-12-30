-- D1 bills every row it reads. These indexes let the queries that run most often read only the rows they want.
-- IF NOT EXISTS: the first deploy stopped partway (D1 refused queries) and left attention_open behind.
CREATE INDEX IF NOT EXISTS attention_open ON attention (module) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS mails_open ON mails (level, at) WHERE done = 0;
CREATE INDEX IF NOT EXISTS mails_sender ON mails (account, sender_hash);
CREATE INDEX IF NOT EXISTS tool_calls_agent ON tool_calls (agent, tool, at);
CREATE INDEX IF NOT EXISTS tools_name ON tools (name) WHERE gone = 0;
CREATE INDEX IF NOT EXISTS deploys_at ON deploys (at);
CREATE INDEX IF NOT EXISTS audit_at ON audit (at);
