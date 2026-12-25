-- Which harness and model a card is meant for. Used by runs, and kept by the import from Switchyard Studio.
ALTER TABLE cards ADD harness TEXT NOT NULL DEFAULT '';
ALTER TABLE cards ADD model TEXT NOT NULL DEFAULT '';
