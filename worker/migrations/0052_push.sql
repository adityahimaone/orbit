-- When the branch of a run was pushed, and where to open a pull request for it.
ALTER TABLE runs ADD pushed_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD compare TEXT NOT NULL DEFAULT '';
