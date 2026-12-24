# Orbit

Personal control plane. This first slice is **read-only**: login, attention list and tailnet devices.

## Run locally with sample data

```sh
(cd web && pnpm install && pnpm build)
export ORBIT_DEV=1 ORBIT_DEMO=1 ORBIT_PIN_PEPPER=$(openssl rand -hex 32)
go run ./cmd/orbit serve
# second shell, same variables: one-time code for the first passkey
go run ./cmd/orbit bootstrap
```

Open http://localhost:8790.

## Production

Bind to loopback behind a Cloudflare Tunnel with an Access application in front. See `.env.example`.
Orbit refuses to start without Access settings unless `ORBIT_DEV=1` on localhost.

## Security model

- Every request needs a valid `Cf-Access-Jwt-Assertion` (signature, issuer, audience, expiry).
- Passkey session (12 h). Locks after 15 min without input; a PIN reopens it, never creates one. Five wrong PINs end the session.
- Writes need a same-origin `Origin` header. Each module has a kill switch.
- Audit log is hash-chained and append-only (`orbit verify`). Removal of the newest rows is not detectable yet.

## Checks

```sh
go vet ./... && go test ./...
(cd web && pnpm test && pnpm build)   # build fails above 200 KB initial JS (gzip)
```

## Not done yet

Cloudflare, GitHub and Renewal modules; outbound notifications; widget drag and drop; splitting the UI onto Workers.
Idle RAM and cold start are not checked in CI. Tailmon needs a read-only token before it should be connected.
