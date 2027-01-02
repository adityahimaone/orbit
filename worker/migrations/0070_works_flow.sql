-- A card can ask for a session in Herdr, a branch of its own name and a second harness to fall
-- back on. A card that was split is a flow: its parts run one after another or side by side.
ALTER TABLE cards ADD COLUMN engine TEXT NOT NULL DEFAULT '';
ALTER TABLE cards ADD COLUMN branch TEXT NOT NULL DEFAULT '';
ALTER TABLE cards ADD COLUMN fallback TEXT NOT NULL DEFAULT '';
-- What else the computer is told about a run, as JSON: engine, branch, parent, update, recheck.
ALTER TABLE runs ADD COLUMN extra TEXT NOT NULL DEFAULT '';
CREATE TABLE flows (card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE, machine TEXT NOT NULL, workspace TEXT NOT NULL, harness TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', effort TEXT NOT NULL DEFAULT '', engine TEXT NOT NULL DEFAULT '', state TEXT NOT NULL CHECK (state IN ('going', 'stuck', 'stopped', 'done')), created_at INTEGER NOT NULL);
-- The words the owner approved for each part. A later edit of the card does not change them.
CREATE TABLE flow_tasks (card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE, flow TEXT NOT NULL REFERENCES flows(card_id) ON DELETE CASCADE, prompt TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, joined INTEGER NOT NULL DEFAULT 0);
CREATE INDEX flow_tasks_flow ON flow_tasks (flow);
