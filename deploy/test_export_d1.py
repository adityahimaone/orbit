"""Exports the oldest and a later Go schema and loads the result into the D1 schema."""
import json
import sqlite3
import unittest
from pathlib import Path

from export_d1 import export

OLD = [
    "CREATE TABLE credentials (id BLOB PRIMARY KEY, data BLOB NOT NULL, label TEXT NOT NULL, created_at INTEGER NOT NULL)",
    "CREATE TABLE modules (id TEXT PRIMARY KEY, enabled INTEGER NOT NULL)",
    "CREATE TABLE renewals (id INTEGER PRIMARY KEY, name TEXT NOT NULL, due TEXT NOT NULL, cycle TEXT NOT NULL, amount TEXT NOT NULL)",
    "CREATE TABLE attention (key TEXT PRIMARY KEY, module TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL, first_seen INTEGER NOT NULL, resolved_at INTEGER, snoozed_until INTEGER)",
    "CREATE TABLE audit (seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL)",
]
LATER = [
    "ALTER TABLE credentials ADD COLUMN used_at INTEGER",
    "CREATE TABLE places (name TEXT PRIMARY KEY, lat REAL NOT NULL, lon REAL NOT NULL)",
    "CREATE TABLE history (key TEXT NOT NULL, at INTEGER NOT NULL, value REAL NOT NULL)",
]
CREDENTIAL = json.dumps({"id": "aGVsbG8=", "publicKey": "d29ybGQ=", "authenticator": {"signCount": 3}})


def source(statements):
    db = sqlite3.connect(":memory:")
    for s in statements:
        db.execute(s)
    db.execute("INSERT INTO credentials (id, data, label, created_at) VALUES ('x', ?, 'mac', 1)", [CREDENTIAL])
    db.execute("INSERT INTO renewals VALUES (1, 'Domain', '2027-01-01', 'yearly', '')")
    db.execute("INSERT INTO audit VALUES (1, 1, 'owner', 'passkey.register', 'mac', '', 'h')")
    return db


def target(lines):
    db = sqlite3.connect(":memory:")
    for file in sorted((Path(__file__).parent.parent / "worker" / "migrations").glob("*.sql")):
        db.executescript(file.read_text())
    db.executescript("\n".join(lines))
    return db


class ExportTest(unittest.TestCase):
    def check(self, db):
        names = [r[0] for r in db.execute("SELECT name FROM renewals ORDER BY id")]
        # The imported row keeps id 1 and does not overwrite the seeded reminders.
        self.assertEqual(names, ["Domain", "Access service token (orbit-agent)", "GitHub token (Orbit, read only)"])
        self.assertEqual(db.execute("SELECT id, counter FROM credentials").fetchone(), ("aGVsbG8", 3))
        self.assertEqual(db.execute("SELECT COUNT(*) FROM audit").fetchone()[0], 1)

    def test_oldest_schema(self):
        self.check(target(export(source(OLD))))

    def test_later_schema(self):
        src = source(OLD + LATER)
        src.execute("INSERT INTO history VALUES ('cpu', 600, 1.5)")
        src.execute("INSERT INTO places VALUES ('sg', 1.3, 103.8)")
        db = target(export(src))
        self.check(db)
        self.assertEqual(db.execute("SELECT COUNT(*) FROM history").fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main()
