-- What a computer running orbit-link can turn on or off: names and buttons, never a command.
ALTER TABLE machines ADD COLUMN power TEXT NOT NULL DEFAULT '';
