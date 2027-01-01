-- Changes to the gateway that an agent asked for over MCP. Nothing in them is secret, and nothing happens until the owner signs.
CREATE TABLE gateway_requests (id TEXT PRIMARY KEY, agent TEXT NOT NULL, at INTEGER NOT NULL, op TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'waiting', change_id INTEGER NOT NULL DEFAULT 0);
