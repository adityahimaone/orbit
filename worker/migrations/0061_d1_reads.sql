-- D1 bills every row it reads. These indexes let the queries that run most often read only the rows they want.
CREATE INDEX attention_open ON attention (module) WHERE resolved_at IS NULL;
CREATE INDEX mails_open ON mails (level, at) WHERE done = 0;
CREATE INDEX mails_sender ON mails (account, sender_hash);
CREATE INDEX tool_calls_agent ON tool_calls (agent, tool, at);
CREATE INDEX tools_name ON tools (name) WHERE gone = 0;
CREATE INDEX deploys_at ON deploys (at);
CREATE INDEX audit_at ON audit (at);
