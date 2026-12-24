-- Where a token goes: '' is the usual Authorization header, 'header:Name' another header, 'query:name' the address.
ALTER TABLE connections ADD COLUMN place TEXT NOT NULL DEFAULT '';
