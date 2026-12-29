-- The branch a card's work starts from. Empty: what is checked out on the computer.
ALTER TABLE cards ADD COLUMN base TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD COLUMN base TEXT NOT NULL DEFAULT '';
