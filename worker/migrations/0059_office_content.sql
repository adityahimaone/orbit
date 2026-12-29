-- Titles and descriptions leave the office computer only while content_at is set: when the owner allowed it, 0 is no.
ALTER TABLE office_plugins ADD COLUMN content_at INTEGER NOT NULL DEFAULT 0;
-- Whether the last report was made with that permission. Until then older items still lack their words.
ALTER TABLE office_plugins ADD COLUMN content_sent INTEGER NOT NULL DEFAULT 0;
-- What the connector says about its way to this tool: ready, no_vpn, unreachable or no_setup.
ALTER TABLE office_plugins ADD COLUMN step TEXT NOT NULL DEFAULT '';
-- When the connector last said hello, with or without the office VPN. 0: never.
ALTER TABLE office_companies ADD COLUMN seen_at INTEGER NOT NULL DEFAULT 0;
-- Descriptions, apart from the items so that a list stays small. A JSON object by item.
CREATE TABLE office_texts (company INTEGER NOT NULL, kind TEXT NOT NULL, texts TEXT NOT NULL, PRIMARY KEY (company, kind));
-- One-time codes that connect a computer.
CREATE TABLE office_codes (company INTEGER PRIMARY KEY, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL);
-- A token made with such a code writes for one company only. Empty: made by hand before, for any.
ALTER TABLE agent_tokens ADD COLUMN company INTEGER;
-- The owner confirmed on 2026-12-29 that there is written permission for the company that is here now. With more than one, each waits for its switch.
UPDATE office_plugins SET content_at = unixepoch() WHERE (SELECT COUNT(*) FROM office_companies) = 1;
-- Where it is not allowed, words that an older connector sent go.
UPDATE office_data SET items = (SELECT json_group_array(json_remove(value, '$.title')) FROM json_each(office_data.items)) WHERE EXISTS (SELECT 1 FROM office_plugins p WHERE p.company = office_data.company AND p.kind = office_data.kind AND p.content_at = 0);
