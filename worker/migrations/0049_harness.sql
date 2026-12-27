-- What each computer says it has: harnesses with their models and effort levels.
ALTER TABLE machines ADD catalog TEXT NOT NULL DEFAULT '';
-- How hard the harness should think. Empty: its own default.
ALTER TABLE cards ADD effort TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD effort TEXT NOT NULL DEFAULT '';
