-- What the desktop app on a computer may do in Orbit: '' (nothing), read, or write.
ALTER TABLE machines ADD COLUMN desk TEXT NOT NULL DEFAULT '';
