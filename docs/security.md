# Security Center

One inbox for what needs fixing, and a list of what was checked. Orbit reads and reports. It never fixes,
rotates or closes anything by itself.

## Read the page

- **Exposed**: something is in the "now" tier. **Unknown**: a check is missing or old. **Clear**: everything
  that should run did, and nothing is urgent.
- A finding closes only when a later complete, successful check no longer sees it.
- Tiers follow named rules (`worker/src/security/rules.ts`). Jev, when on, may only move a finding between
  "this week" and "later", and never sees secrets.

## What works with no setup

Signals the other modules already raise, Orbit's own setup (passkeys, idle tokens, link.json rights,
backup read-back) and refused sign-ins.

## Worker tokens (optional)

| Secret | Permission to add (read only) | What it adds |
|---|---|---|
| `ORBIT_GITHUB_TOKEN` | Dependabot alerts | alerts per repository. Also turn **Dependabot alerts** on in each repository: Settings > Code security |
| `ORBIT_CF_TOKEN` | Zone Settings Read, Access: Audit Logs Read | TLS settings, DNSSEC, dangling DNS records, refused Access sign-ins |

## Scanner on a computer (Orbit Link)

Add a `scan` part to that computer's `link.json`. Without it, the computer scans nothing.

```json
"scan": {
  "every_hours": 24,
  "token": "ORBIT_SCAN_GITHUB_TOKEN",
  "repos": ["you/orbit"],
  "gitleaks": "/usr/local/bin/gitleaks",
  "gitleaks_sha256": "<sha256 of that file>",
  "host": true
}
```

- **Token**: a fine-grained GitHub token with Contents and Metadata, both read, and nothing else. On the VPS
  put `ORBIT_SCAN_GITHUB_TOKEN=...` in `/etc/orbit/link.env` (mode 0600). Never paste it into Orbit or a chat.
- **gitleaks**: install a [release](https://github.com/gitleaks/gitleaks/releases), check it against the
  release checksums, then run `sha256sum /usr/local/bin/gitleaks` and put the result in `gitleaks_sha256`.
  The scanner tests it on a planted secret before trusting a clean result.
- `git` must be installed. `all_repos: true` takes every repository of the token's owner instead of `repos`.
- **SSH logins** (Linux): `sudo usermod -aG systemd-journal orbit-link`, then restart `orbit-link`.
- **Memory**: the unit caps `orbit-link` at 256 MB. If a large repository makes the scan fail, raise it with
  `sudo systemctl edit orbit-link` (`[Service]` then `MemoryMax=512M`).

Try it first: `orbit-link scan` runs the checks once, prints the result and sends nothing. The command reads
the environment of your shell, not `link.env`.

The computer needs to reach `api.osv.dev`, `www.cisa.gov` and `api.first.org` (known vulnerabilities, known
exploited ones, exploit likelihood). Package names and versions go to OSV; CVE numbers go to FIRST.

### Look at a server from outside

On a second server (for example the Tokyo one), list the server to try. Its address stays in that file.

```json
"scan": { "outside": [{ "name": "sg", "address": "<public address>", "expect": 443 }] }
```

`expect` is a port that is certainly open. If it does not answer, the look counts as failed, not as clean.
Only try servers you own.

## Tripwires

Security > Playbooks makes a decoy token that Orbit never uses. Keep it where a thief would look, next to an
Access service token. Any use is a "now" finding and a message.

## Messages

Settings > Notifications > Security Center. A message says what kind of thing it is, never which package,
file or address. Dates and problems that another module already sends are not sent twice.
