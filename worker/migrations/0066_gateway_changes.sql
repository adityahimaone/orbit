-- Settings the owner signed on the Gateway page, waiting for orbit-gateway to fetch them. The gateway checks the signature itself.
CREATE TABLE gateway_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, text TEXT NOT NULL, proof TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', error TEXT NOT NULL DEFAULT '', done_at INTEGER NOT NULL DEFAULT 0);
