-- The person who may use this agent's address by signing in through Cloudflare Access instead of with a token. Empty: token only.
ALTER TABLE agents ADD COLUMN signer TEXT NOT NULL DEFAULT '';
