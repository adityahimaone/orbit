-- The timeline reads the runs of a stretch of time.
CREATE INDEX IF NOT EXISTS runs_created ON runs (created_at);
