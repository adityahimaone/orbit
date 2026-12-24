-- What the owner does about the counts: a goal per number, steps ticked off, and reminders for single
-- items. A reminder holds the address of an item (its ID) and words the owner typed, nothing from Bitwarden.
CREATE TABLE vault_targets (metric TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE vault_steps (step TEXT PRIMARY KEY, done_at INTEGER NOT NULL, count_then INTEGER);
CREATE TABLE vault_rotations (id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE, label TEXT NOT NULL, due TEXT NOT NULL, every INTEGER NOT NULL);
