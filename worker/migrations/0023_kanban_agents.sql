-- What agents may do with a board: nothing, read it, or change it. The tool rules still apply on top.
ALTER TABLE boards ADD agents TEXT NOT NULL DEFAULT 'write';
