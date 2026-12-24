# Orbit

Personal control plane. Devices, Cloudflare, GitHub and Renewal. External systems are **read-only**; renewal dates are entered by hand.

Runs on Cloudflare: one Worker (UI + API, `worker/`), D1, and a cron trigger. A small agent on the
VPS (`cmd/orbit-agent`) pushes the Tailscale and Tailmon snapshot outward.

## Run locally with sample data

```sh
(cd web && pnpm install && pnpm build)
cd worker && pnpm install
printf 'ORBIT_ORIGIN=http://localhost:8790\nORBIT_DEV=1\nORBIT_DEMO=1\nORBIT_PIN_PEPPER=%s\n' "$(openssl rand -hex 32)" > .dev.vars
npx wrangler d1 migrations apply orbit --local
npx wrangler d1 execute orbit --local --file scripts/demo.sql
npx wrangler dev --port 8790
# second shell, in worker/: one-time code for the first passkey
node scripts/admin.mjs bootstrap --local
# sample devices, from the repository root
ORBIT_URL=http://localhost:8790 ORBIT_AGENT_TOKEN=$(node worker/scripts/admin.mjs agent-token dev --local | tail -1) go run ./cmd/orbit-agent -demo
```

Open http://localhost:8790.

## Deploy

See [docs/DEPLOY.md](docs/DEPLOY.md). The Worker serves nothing until Cloudflare Access settings and the
PIN pepper are set.

## Security model

- Every request, static files included, needs a valid `Cf-Access-Jwt-Assertion` (signature, issuer, audience, expiry).
- Passkey session (12 h). Locks after 15 min without input; a PIN reopens it, never creates one. Five wrong PINs end the session.
- Writes need a same-origin `Origin` header. Each module has a kill switch.
- The agent has its own Access application (service token) and its own revocable token, and can only write the devices snapshot.
- Audit log is hash-chained and append-only (`node scripts/admin.mjs verify`). Removal of the newest rows is not detectable yet.
- Tabs poll `/api/events` for a revision number every 15 s. There is no long-lived stream: it would
  spend the Worker CPU limit and need D1 polling anyway.

## Checks

```sh
(cd web && pnpm test && pnpm build)    # build fails above 200 KB initial JS (gzip)
(cd worker && pnpm check)              # typecheck, plus tests on a real local D1
go vet ./... && go test ./...
```

## UI

The Kokpit design system lives in `web/src/theme.css` (tokens and component styles) and `web/src/ui/`.
Behaviour comes from [UI SDK](https://ui-sdk.dev) (`@ui-sdk/react`, headless, pinned beta); the looks are ours.

## Not done yet

Outbound notifications, R2 backup freshness and cost, Cloudflare analytics and WAF events.
Cold start is not checked in CI. Tailmon needs a read-only token before it is connected.
