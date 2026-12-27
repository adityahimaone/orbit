-- The Worker script behind an app, for its requests, errors and deploys.
ALTER TABLE monitors ADD COLUMN script TEXT;
-- CPU, memory and traffic of the VPS services: one row per minute (two days), folded per hour (90 days).
CREATE TABLE unit_usage (size INTEGER NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (size, at)) WITHOUT ROWID;
