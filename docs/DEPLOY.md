# Deploy

The UI runs on Cloudflare Workers (static assets). The Go API and SQLite stay on the VPS and are
reached through Cloudflare Tunnel on the same hostname. Cloudflare Access protects the whole hostname.

Replace `orbit.example.com` with your hostname. Keep every secret in the places below, never in git or chat.

## 1. Access application (dashboard)

Zero Trust > Access > Applications > Add > Self-hosted. Domain `orbit.example.com`, policy: Allow, your email only.
Note the **Application Audience (AUD)** tag and your team domain.

## 2. Binary on the VPS

Run the `release` workflow (Actions tab, or push a `v*` tag), download `orbit-linux-amd64`, copy it to the VPS, then:

```sh
mkdir orbit && tar -xzf orbit-linux-amd64.tar.gz -C orbit && sudo orbit/install.sh orbit/orbit
sudoedit /etc/orbit/orbit.env          # origin, AUD, team domain, module tokens
sudo systemctl enable --now orbit
```

To upgrade, repeat the first line. Back up `/var/lib/orbit` and `/etc/orbit/orbit.env` separately:
the pepper in the env file is what protects the PIN hash if the database leaks.

## 3. Tunnel

```sh
cloudflared tunnel login
cloudflared tunnel create orbit
cloudflared tunnel route dns orbit orbit.example.com
```

Use `deploy/cloudflared.example.yml` as `/etc/cloudflared/config.yml`, then `sudo cloudflared service install`.
If this VPS already runs a tunnel, add the ingress rule to it instead.

At this point Orbit works: the Go binary also serves the UI. Steps 4 and 5 move the UI to Workers.

## 4. UI on Workers (GitHub settings > Secrets and variables > Actions)

| Name | Kind | Value |
|---|---|---|
| `ORBIT_HOSTNAME` | variable | `orbit.example.com` |
| `CLOUDFLARE_API_TOKEN` | secret | token from the "Edit Cloudflare Workers" template, limited to your account and zone |
| `CLOUDFLARE_ACCOUNT_ID` | secret | account ID |

Then run the `deploy-ui` workflow.

## 5. Send `/api/*` past the Worker (dashboard)

Your zone > Workers Routes > Add route: `orbit.example.com/api/*`, Worker: **None**.
A route without a Worker overrides the broader `orbit.example.com/*`.
If `/api/auth/state` returns HTML, this route is missing.

## 6. First login

```sh
sudo orbitctl bootstrap      # one-time code, 10 minutes
```

Open `https://orbit.example.com`, enter the code, create a passkey. Add a second one in Pengaturan.

## Check

- A private window without Access login must not reach the app or `/api/auth/state`.
- `systemctl status orbit` shows memory under 80 MB.
- `sudo orbitctl verify` reports the audit chain is intact.

## Roll back

UI: `npx wrangler@4.177.0 rollback` in `web/`, or delete the `orbit.example.com/*` route to serve the UI from the VPS again.
API: install the previous release tarball.
