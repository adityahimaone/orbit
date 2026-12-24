# Browser companion extension (plan, not built)

A small Manifest V3 extension that shows the health numbers Orbit already has, and makes passwords.
It is **not** a password manager and does not replace Bitwarden's own extension.

## Scope

| Does | Never does |
|---|---|
| Badge with the number of reused and weak passwords | Autofill, or read or write any form field |
| Popup with the counts, their age and a link to `/passwords` | Open, unlock or read the Bitwarden vault |
| Password and passphrase generator in the popup, offline | Content scripts on any page |
| Say when the last check is old | Store or send generated passwords |

## Manifest

- `permissions`: `storage` (settings and last counts), `alarms` (refresh every few hours).
- `host_permissions`: the one Orbit origin, nothing else.
- No `content_scripts`, `tabs`, `activeTab`, `scripting`, `webRequest`, `nativeMessaging` or `clipboardRead`.
- No remote code. The generator and the EFF word list ship inside the package.

## The API (built)

`GET /api/agent/vault` with a token of scope `vault-read`:

```json
{ "checked_at": 1700000000, "stale": false, "leaks_checked_at": 1700000000,
  "counts": { "total": 23, "reused": 18, "weak": 9, "old": 0, "plain_http": 2, "no_totp": 23, "leaked": null } }
```

`counts` and the times are `null` until a check has run. `leaked` is from the last check that looked.
The answer holds no rotation reminders, goals, labels or item IDs.

It uses the same two locks as every other `/api/agent/*` route:

1. A Cloudflare Access service token (`CF-Access-Client-Id`, `CF-Access-Client-Secret`) on the
   `api/agent` application. Make a separate one, `orbit-extension`, so that it can be revoked alone.
2. An Orbit token from `node scripts/admin.mjs agent-token browser vault-read`, sent as
   `Authorization: Bearer …`. It cannot send data. It can be revoked in Settings > Security.

The module switch for Passwords turns the route off.

## Risk to accept before building

The extension has to keep both secrets in `chrome.storage.local`, which is not encrypted: anyone who
can read the browser profile can read them. With them they can fetch the counts above, which say how
weak the vault is, and no more. Never give this token another scope. The service token also passes
Cloudflare Access for the other `/api/agent/*` paths, where each still asks for its own Orbit
credential.

## Open points

1. Check that a request from the extension's service worker with those headers passes Access
   (fetch with `credentials: 'omit'`). Not tried yet.
2. Chrome only, or Firefox too? Proposed: Chrome first.
3. How to share `web/src/generate.ts` without a second copy. Proposed: an `extension/` folder that
   imports it and is built by Vite.

## Build list

- [ ] `extension/` with manifest, service worker (alarm, fetch, badge) and popup
- [ ] Settings page for address and the two secrets, with a "forget" button
- [ ] Popup generator reusing `generate.ts`, `clipboard.ts` and the word list
- [ ] CI check that the manifest asks for nothing beyond the list above
