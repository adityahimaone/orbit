# Database pages never read rows

Orbit is reachable from the internet and holds many credentials, so a stolen session must not become a copy of every app's
data. The database pages show size, traffic, slow statements and health only; there is no row browser and no SQL console.

## Consequences

- The Cloudflare token gets no D1 permission, because a D1 Read token can run SELECT (reported by a user, see the plan).
  D1 database names are therefore typed or pasted once by the owner.
- Turso is read with a platform token of scope `read`.
- A custom libSQL server needs a database token, which could read rows. Orbit sends it only a fixed list of catalogue
  statements, and the page says what the token is able to do.
