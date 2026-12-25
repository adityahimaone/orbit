-- What a computer running orbit-link can turn on or off: names and buttons, never a command
-- or a host.
ALTER TABLE machines ADD COLUMN power TEXT NOT NULL DEFAULT '';
ALTER TABLE machines ADD COLUMN terminals TEXT NOT NULL DEFAULT '';
