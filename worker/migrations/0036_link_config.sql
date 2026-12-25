-- Whether a computer lets Orbit change its link.json: '' (no), direct, confirm or readonly.
ALTER TABLE machines ADD COLUMN manage TEXT NOT NULL DEFAULT '';
