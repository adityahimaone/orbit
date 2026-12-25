# Database rows are copied for backups, never shown

Orbit is reachable from the internet and holds many credentials, so a stolen session must not become a way to read every
app's data. The database pages show names, sizes, row counts, traffic and health; there is no row browser and no SQL
console. The one place rows move is the backup the owner asked for: D1 is copied into a new database in the owner's own
Turso, and nothing is read back except row counts.

## Considered Options

- Never read rows at all (the earlier rule): no backups and no table list.

## Consequences

- The Turso token needs `read`, `db:create`, `db:delete` and `db:mint-token`. A stolen Worker secret could then delete
  databases in that Turso organization or group. Orbit itself deletes only backups it made, after a passkey or PIN.
- Another D1 can be added with a Cloudflare token with D1 Read. Such a token can run SELECT, so it is stored encrypted.
- A backup holds everything Orbit's database holds, apart from sessions and work mail (0001).
- A custom libSQL server gets a fixed list of catalogue statements and row counts.
