-- After a cautious agent reads from a server that holds text of other people, its next changes ask first.
ALTER TABLE agents ADD COLUMN cautious INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agents ADD COLUMN outside_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE connections ADD COLUMN outside INTEGER NOT NULL DEFAULT 1;
ALTER TABLE approvals ADD COLUMN caution INTEGER NOT NULL DEFAULT 0;
UPDATE connections SET outside = 0 WHERE url = 'orbit://self';
