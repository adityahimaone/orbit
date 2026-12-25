-- The host name a computer says it has, which is how Tailscale names it too.
ALTER TABLE machines ADD COLUMN host TEXT NOT NULL DEFAULT '';
