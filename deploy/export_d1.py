#!/usr/bin/env python3
"""Export the VPS SQLite database as SQL for D1.

    sudo python3 export_d1.py /var/lib/orbit/orbit.db orbit-export.sql

Carries passkeys (public keys), renewals, module switches, map places, attention,
history and the audit chain. Sessions and the PIN are left behind on purpose:
sign in with a passkey and set the PIN again. The output holds no private key and
no token, but it does hold your audit log: it is written 0600, delete it after use.
"""
import base64
import json
import os
import sqlite3
import sys


def b64url(std):
    return base64.urlsafe_b64encode(base64.b64decode(std)).decode().rstrip("=")


def lit(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return repr(v)
    if isinstance(v, bytes):
        v = v.decode()
    if "\0" in v:
        raise SystemExit("NUL byte in a text value")
    return "'" + v.replace("'", "''") + "'"


def insert(table, cols, row, verb="INSERT OR REPLACE"):
    return f"{verb} INTO {table} ({', '.join(cols)}) VALUES ({', '.join(map(lit, row))});"


def export(db):
    out = []
    for data, label, created, used in db.execute("SELECT data, label, created_at, used_at FROM credentials"):
        c = json.loads(data)
        out.append(insert("credentials", ["id", "public_key", "counter", "transports", "label", "created_at", "used_at"],
                          [b64url(c["id"]), b64url(c["publicKey"]), c["authenticator"]["signCount"],
                           json.dumps(c.get("transport") or []), label, created, used]))
    tables = {
        "renewals": ["id", "name", "due", "cycle", "amount"],
        "modules": ["id", "enabled"],
        "places": ["name", "lat", "lon"],
        "attention": ["key", "module", "severity", "title", "detail", "first_seen", "resolved_at", "snoozed_until"],
    }
    for table, cols in tables.items():
        out += [insert(table, cols, r) for r in db.execute(f"SELECT {', '.join(cols)} FROM {table}")]
    slots = {}
    for key, at, value in db.execute("SELECT key, at, value FROM history"):
        slots.setdefault(at, {})[key] = value
    out += [insert("history", ["at", "data"], [at, json.dumps(v)]) for at, v in sorted(slots.items())]
    # Plain INSERT: the audit table is append-only, so this must run against an empty one.
    cols = ["seq", "at", "actor", "action", "target", "prev_hash", "hash"]
    out += [insert("audit", cols, r, "INSERT") for r in db.execute(f"SELECT {', '.join(cols)} FROM audit ORDER BY seq")]
    return out


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    src, dst = sys.argv[1:]
    if not os.path.isfile(src):
        raise SystemExit(f"no database at {src}")
    db = sqlite3.connect(f"file:{src}?mode=ro", uri=True)
    lines = export(db)
    fd = os.open(dst, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"wrote {len(lines)} statements to {dst}")


if __name__ == "__main__":
    main()
