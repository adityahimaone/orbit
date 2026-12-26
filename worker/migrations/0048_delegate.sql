-- Where a card is to be run. Set by the owner only.
ALTER TABLE cards ADD machine TEXT NOT NULL DEFAULT '';
ALTER TABLE cards ADD workspace TEXT NOT NULL DEFAULT '';
-- What the owner approved with the passkey, kept so that a failed run can be tried again with the same words.
ALTER TABLE runs ADD prompt TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD resume INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD attempt INTEGER NOT NULL DEFAULT 0;
-- 1: not sent yet, because the computer is away.
ALTER TABLE runs ADD waiting INTEGER NOT NULL DEFAULT 0;
