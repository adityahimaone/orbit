-- interview: the harness talks the task through with the owner before it changes anything.
-- progress: how far a run is, as JSON, for the board. See worker/src/run-progress.ts.
ALTER TABLE cards ADD COLUMN interview INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN progress TEXT NOT NULL DEFAULT '';
