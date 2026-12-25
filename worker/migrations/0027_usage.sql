-- One row a day of what Cloudflare and GitHub counted, so the charts go back further than the 31 days Cloudflare keeps.
CREATE TABLE usage_days (day TEXT PRIMARY KEY, data TEXT NOT NULL) WITHOUT ROWID;
