# Orbit plan: app monitoring, MCP and skills hub, Bitwarden

Status: proposal, 2026-12-24. Nothing here is built yet.

"Checked" means read in source code or official docs on that date. "To confirm" means it must be tested
before code depends on it. Sources are listed at the end.

## 1. Summary

Three new modules on the existing Cloudflare Worker, D1 and VPS agent:

| Module | What you get | First useful slice |
|---|---|---|
| **Apps** | Uptime Kuma style status for 9Router, IDX, Social Vault, Studio and the rest, with Grafana style charts | Status page for 9 public apps; needs no new secrets |
| **MCP and skills hub** | One MCP endpoint for all your agents, as in Executor: connections, tool policies, approvals, skills, call log | Studio's MCP server behind Orbit, read-only tools, one agent |
| **Bitwarden** | Password health, links from Orbit items to vault items, one place for deploy secrets | Counts of reused, weak and old passwords, computed on your Mac |

Recommended order: Apps, alerts, MCP hub, skills, Bitwarden, code mode. Apps comes first because it is the
smallest, needs no credentials, and the hub later reuses it to show whether an MCP server is up.

### Decisions needed

| # | Question | Recommended default | Why |
|---|---|---|---|
| D1 | Build the hub in Orbit, or run Executor itself? | **Build in Orbit** | Section 4.1. Executor's current self-host is a Docker container, and your VPS has 2 GB RAM and no Docker |
| D2 | May the Worker call MCP servers on your VPS through their public HTTPS address? | **Yes, public HTTPS only** | Today's rule is "the Worker never connects to the VPS". Studio's `/mcp` already has a public address, so this opens no new port. Tailnet-only services stay unreachable |
| D3 | How much of Bitwarden may Orbit see? | **Counts and links only** | A stolen Orbit session must not become a stolen vault |

Workers Paid ($5 a month) is needed only for code mode (phase 6), or earlier if CPU limits are hit.

## 2. Where Orbit is today

- One Worker (UI and API), D1, a one-minute cron, and `orbit-agent` on the VPS that only pushes outward.
- Modules: Devices, Cloudflare, GitHub, Renewal, plus Log. Each has a kill switch.
- Every request passes Cloudflare Access, then a passkey session. The audit log is hash-chained.
- Initial JS is 181 KB of a 200 KB budget, so everything below must be lazy-loaded.

Facts in the code that shape this plan:

1. **`Registry.tick()` runs one source per minute.** Minute-level checks would compete with GitHub and
   Cloudflare. Probes need their own step in the tick.
2. **An invocation on the Free plan may make 50 outgoing requests,** and the Cloudflare module can already use
   40 for hostname checks. Probes plus that source must stay under 50 together.
3. **Agent tokens have no scope.** Any agent token can write devices. New push endpoints need scopes first.
4. **`history` keeps 7 days in 10-minute slots.** That is too coarse for uptime, so Apps gets its own tables.
5. **There are no outbound notifications.** Monitoring that nobody hears about is only half useful, so alerts are
   phase 2.

## 3. Apps module: status and charts

### 3.1 What can be monitored

Read from your repositories and `vps-infra`. Hostnames are under your zone.

| App | External check | What it proves | Extra data available |
|---|---|---|---|
| 9Router | `GET /api/health` returns `{ok:true}` | Process and route are up | `/api/version` is public: current, latest, `hasUpdate`. Usage needs a login (3.6) |
| IDX | `GET /api/health` | Up, **and data is fresh** through `snapshot_date` | `total_tickers`, market session, extension and collector state |
| Social Vault | `GET /api/health` | Up only: the handler returns a constant and does not touch the database | `/api/stats` with the API key |
| Switchyard Studio | `GET /healthz` | Up only, also a constant | `/api/v1/*` with a `read` scoped token |
| Job agent | `GET /health` | Up, plus version | Timer result from systemd |
| Tailmon | `GET /login` returns 200 | Up; it has no health route | Already used by Devices |
| CPNS | `GET /api/health` returns `{ok:true}` | Worker is up | Deployments, from the Cloudflare module |
| Portfolio | `GET /` with an expected word | Page renders | Same |
| Notes | `GET /api/health` | Up | To confirm: its hostname has no entry in the current Caddyfile |
| node-agent | none; tailnet only and its token can run shell commands | systemd state only | **Never give Orbit this token** |
| Caddy, Syncthing, Nouride | none | systemd state only | |
| Timers: backup, restore drill, IDX collect, alerts, EOD, job run | none | Last run, result, next run | Backup freshness comes from here |
| GlazeClip | none; it is a desktop app without a server | | Latest GitHub release only. Its vault and clips stay out of Orbit |

Two traps the checks must handle:

- **Redirects count as failures.** Your Caddy sends unknown subdomains to the main site with a 302. A checker that
  follows redirects would report a deleted route as healthy.
- **HTTP 200 is not enough.** IDX can answer `ok` with last week's data. Each monitor can assert a JSON field and a
  freshness rule, which for IDX is "`snapshot_date` is the latest trading day".

### 3.2 Two viewpoints

The Worker checks the public address. The agent checks `systemd` and the local port. Together they say *where* a
problem is, which one viewpoint cannot:

| Public check | On the VPS | Orbit says |
|---|---|---|
| ok | ok | Up |
| fails | ok | Route problem: DNS, Cloudflare or Caddy |
| fails | fails | App is down |
| ok | fails | Degraded: the unit is unhealthy but still answers |
| most fail | agent silent | VPS or its network is down (one incident, not ten) |
| ok | agent silent | Up, inside view unknown |

### 3.3 Status rules

- States: `up`, `degraded` (slow, or an assertion failed), `down`, `unknown`, `paused`.
- `down` after 3 failed checks in a row, `up` again after 2 good ones. Both are adjustable per monitor.
- `unknown` is never counted as up or down. Uptime is shown with its coverage, for example
  "99.95%, 98% of the time measured", and gaps stay visible as gaps.
- Maintenance windows pause alerts and are left out of the uptime figure.
- Fastest interval is one minute, the cron minimum. Uptime Kuma can go faster; for personal apps that is not
  worth a second server.

Orbit cannot report its own outage. The VPS already has a watchdog that sends Telegram messages, so it gets one more
check: Orbit's last accepted agent push. Built as `deploy/orbit-watch.sh`, which ships with the agent and sends through
the VPS's `vps-notify.sh`, so `vps-infra` does not change.

**Alerts, as built.** Down is sent at once; a warning (stale IDX data, failed backup, silent agent) after 5 minutes.
Everything due in the same minute is one message. In quiet hours (22:00 to 07:00 WIB, adjustable) down arrives without
a sound and warnings wait. Pausing an app, maintenance and a silent agent are never reported as a recovery.

### 3.4 Data model

Built as `worker/migrations/0003_apps.sql`: `monitors`, `probe_minutes`, `uptime`, `incidents`, `maintenance`, and a
`scopes` column on `agent_tokens`. The migration also adds the apps of section 3.1.

`probe_minutes` holds one row a minute for **all** monitors as JSON, the same trick `history` uses. `uptime` does the
same per hour and per day (days start at midnight WIB), so the 90-day view reads 90 rows instead of 26,000.

Measured on a local D1: one hour of cron with 8 monitors writes 249 rows, which is about 6,000 a day, or 6% of the
Free limit of 100,000. The minute cleanup after 48 hours adds about 1,400, and the services push about as much as the
devices push does today.

Minute data is kept 48 hours and hourly data 13 months. Percentiles cannot be averaged, so each period stores a latency
histogram and p95 is estimated from it.

### 3.5 API

```
GET    /api/m/apps/list                     monitors, current state, 90-day bars, sources
GET    /api/m/apps/:id/series?range=24h     latency and state; 1h 24h 7d 30d 90d
GET    /api/m/apps/:id/incidents
POST   /api/m/apps/monitors                 create; PUT and DELETE monitors/:id (all audited)
POST   /api/m/apps/maintenance              DELETE maintenance/:id ends it
POST   /api/sources/probes/refresh          check now (existing route: audited and rate limited)
POST   /api/agent/services                  units and timers from the VPS (scope: services)
```

`moduleRoute` accepts only `list` for reads today. It gains a `reads` table next to `writes`, so new modules still
need no core change beyond registration.

The agent sends only units on an allowlist in `agent.env`: name, active state, since, restart count, memory, and for
timers last run, result and next run. No logs, command lines or environment. Restarting a service from Orbit is a
**dangerous** action and is not in this plan.

### 3.6 9Router usage charts

Requests, tokens and cost by model come from `/api/usage/stats`. Checked: it accepts a dashboard login cookie or the
local CLI token, and the same CLI token also opens shutdown and database settings. So the token stays on the VPS, the
agent calls that one path on localhost, and it pushes totals only. Prompts, request logs and keys are never read.

### 3.7 Charts with bklit

Checked by installing and building it:

- `@bklit/ui` is `0.1.0-beta.1`, MIT, and needs React 18 or 19. The npm package does not need Tailwind; the shadcn copy
  does. Orbit has no Tailwind, so we use the package.
- Size without React: line chart 103 KB, area chart 105 KB, area + line + bar together **117 KB gzip**, plus 7 KB CSS.
- That is over half the page budget, so charts load only when a detail view opens. Initial JS stays under 200 KB,
  and the build check gets a second limit for the chart chunk (130 KB).

| Need | Component |
|---|---|
| Response time, memory | Area or line chart with tooltip and crosshair |
| 9Router requests and tokens per day | Bar chart |
| 90-day uptime strip, hub sparklines | Orbit's own small component: always visible, so it must not cost 117 KB |

Rules: wrapped once in `web/src/ui/charts.tsx`; colours map to Kokpit tokens; exact version pinned because it is beta;
reduced motion respected; every chart has a text summary and a table view. Confirmed: with
`connectNulls={false}` missing data draws as a gap.

### 3.8 Screens

- **Apps**: headline ("All 9 apps are up" or "2 need attention"), then grouped rows with state, uptime strip, uptime,
  p95 and last check. Under it: timers and backups.
- **App detail**: fault location sentence, range picker, latency chart, incidents, open-app link. Version and update of 9Router move
  to phase 5 with its usage charts.
- **Hub**: one Apps widget, and incidents in Attention and the activity timeline.
- **Log**: incidents appear as events with filters.

A public status page is left out. It would show your infrastructure to strangers for little benefit.

## 4. MCP and skills hub

> Continued in [docs/mcp-hub.md](docs/mcp-hub.md), approved on 2026-12-24. That plan replaces 4.1, 4.2 and 4.5, and the
> order of the phases after 3 in section 7. It also replaces decision D2: computers may now connect out to Orbit and share
> local servers. The rest of this section describes what is built and stays valid.

### 4.1 Build or run Executor

| | Run Executor | Cloudflare MCP portal | **Build in Orbit** |
|---|---|---|---|
| Fit | Full product | Aggregates servers, curates tools, code mode | Only what you use |
| Hosting | Current v2 self-host is one Docker container with a database | Managed | Existing Worker and D1 |
| Approvals | Yes | None described in its docs | Yes, with passkey for risky calls |
| Devices, incidents, renewals as tools | Would need an app that calls Orbit | Needs Orbit as an MCP server | Built in |
| Audit | Its own log | Its own log | Same hash-chained log |
| Cost | RAM on a 2 GB VPS | Plan limits not stated in its docs | Our code to maintain |

Recommendation: build it, and borrow Executor's model. It is MIT licensed, so patterns and small parts can be reused
with attribution. The honest downside is maintenance: Executor's team ships quickly and we will not match its breadth.
If you later want its catalog, Executor's `/mcp` can be added to Orbit as one more connection.

### 4.2 Parity with Executor

| Executor | Orbit | Phase |
|---|---|---|
| One MCP endpoint for every agent | `/mcp/<profile>` | 3 |
| Accounts, encrypted, never shown to agents | Connections | 3 |
| Remote MCP server by URL | Yes: none or bearer first, OAuth next | 3, 4 |
| `search`, `describe`, `call`, `resume`, `skills` tools | Same names | 3, 4 |
| Tool rules: run, ask, deny | Allow, ask, block, with stricter defaults | 3 |
| Scoped connections | Agent profiles for Muse, Claude, agy and DSH | 3 |
| Activity | Log and per-tool charts | 3 |
| Skills | Registry, diff, sync | 4 |
| OpenAPI import | Yes, operations picked by hand | 5 |
| `execute` (code mode) | Yes, on Dynamic Workers | 6 |
| Catalog | Short curated list, checked by hand | 5 |
| Schedules | Read-only tools, after code mode has proven itself | later |
| GraphQL, webhooks, workflows, app pages, publishing, teams | Not planned: large, and nothing in your list needs them | no |

One deliberate difference. Executor preselects "Automatic" approval for browser sign-in, which accepts approval
requests without a separate prompt. Orbit has no such mode: "ask" always means you, in Orbit.

### 4.3 How a call works

```
agent ── Access ── /mcp/<profile> ── agent token ── policy ──┬─ allow ─ call upstream ─ filter ─ result
                                                             ├─ ask ─── approval queue ─ you ─ resume
                                                             └─ block ─ refused and logged
```

1. Access admits the request: a service token per agent now, Managed OAuth later for clients that sign in through a
   browser, such as claude.ai connectors.
2. The profile decides which connections and tools exist for this agent. Others are not listed at all.
3. The policy is checked in the Worker, never in the agent.
4. Orbit decrypts the credential, sends it only to that connection's saved origin, and refuses redirects.
5. The result is limited to 1 MB, exact credential values are masked, and the call is logged.

Exposing search tools instead of everything matters here: Studio alone has 67 tools, and listing them all would fill an
agent's context before it starts.

**Protocol.** MCP `2026-07-28` is stateless, so no Durable Object is needed. `createMcpHandler` from the official SDK
also accepts stateless 2025 clients. For approvals, new clients get the protocol's `input_required` result; older ones
get an approval link and call `resume`. To confirm: which protocol version each of your four agents speaks, and whether
it can send custom headers.

### 4.4 Tool policies

- A new tool starts as **ask**. Several tools can be selected and changed in one action.
- A server's own `readOnlyHint` is a suggestion for you, not a permission. The server wrote it.
- **Tool definitions are pinned by hash.** If a description or schema changes, the tool returns to review and shows a
  diff. This stops a server from quietly changing what an approved tool does.
- Approvals show the agent, tool and full arguments, last 15 minutes, work once, and are bound to those arguments. A
  tool marked **dangerous** needs a fresh passkey login.
- Always blocked: office systems, stock orders, job applications, sending email, and any Bitwarden MCP server.
- Kill switches: whole hub, one connection, one agent. All take effect on the next call.

### 4.5 Your MCP servers

| Server | State today (checked) | Needed |
|---|---|---|
| Switchyard Studio | Streamable HTTP at `/mcp`, bearer tokens with `read`, `write`, `admin` scopes enforced per call | **Nothing. First connection, with a `read` token** |
| Social Vault | stdio only, 10 tools; its single API key can also write | Small PR there: serve `/mcp` over HTTP as Studio does, and add a read-only key |
| Notes (braind) | `/mcp` on the tailnet and a local socket only | Stays private in this plan. Reaching it needs a relay in the agent, which is a separate decision |
| Orbit | none | Built-in tools: device, app, incident, renewal and attention status. Read only |
| IDX | none | Later, read-only analysis. Never orders |
| GlazeClip, node-agent | | Never connected: secrets and shell access |

### 4.6 Credentials

- AES-256-GCM in the Worker. The key is a Worker secret, `ORBIT_VAULT_KEY`, so a copy of D1 alone is useless.
- A fresh nonce for every write. The connection id and key version are authenticated with the data, so a stored value
  cannot be moved to another connection.
- Write-only: the UI and API can replace a credential but never return it.
- If the key is lost, connections must be reconnected. Nothing else is affected.
- OAuth refresh tokens often rotate, so two parallel calls can invalidate each other. A lease row in D1 lets one call
  refresh while the others wait.

### 4.7 Data model

`connections` and `tools` are built in `worker/migrations/0005_tools.sql`. Two changes from the sketch below. The
credential is bound to the server's origin as well as the connection id. A tool keeps its approved definition, not only a
hash, so a change can be shown side by side.

The MCP client is about 170 lines in `worker/src/mcp.ts` instead of the official package, whose client alone is 96 KB
gzip in the Worker. Checked against a locally built Switchyard Studio (protocol 2025-11-25, 67 tools) and the official
TypeScript server (2026-07-28).

The agent address is built in `worker/src/hub.ts`, with `agents` (called `profiles` in the sketch) and `tool_calls` in
`worker/migrations/0006_agents.sql`. Choices made there:

- An agent has a list of servers. The rule of a tool is the same for every agent; rules per agent can come later.
- Blocked and changed tools are not listed.
- A call goes in the audit log unless the server says the tool only reads. Studio says that for none of its tools, so
  all its calls are recorded there.
- Orbit's own server code is about 200 lines and answers `2026-07-28` and the 2025 versions without a session. Checked with
  Claude Code 2.1.358, the official TypeScript client in both versions, and a locally built Studio.
- Approvals are in `worker/src/approvals.ts` and `0007_approvals.sql`. Every client uses `resume`; the protocol's
  `input_required` result is left out, since one way that works everywhere is easier to check than two.
- An approval pins the agent, the server address, the tool's definition and the arguments. The arguments are sealed with
  the vault key and wiped after use, refusal or expiry. The audit log keeps the approval id, not a hash of the arguments:
  short arguments could be guessed from a hash.
- The 15 minutes start again when you approve, so the agent has time to pick it up. "Fresh passkey" for a dangerous tool
  means a login from the last 5 minutes.
- The Access service token is not tied to one agent; the Orbit token is what identifies it.

```sql
CREATE TABLE connections (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, url TEXT NOT NULL, auth TEXT NOT NULL, secret BLOB, nonce BLOB, key_version INTEGER, expires_at INTEGER, secret_ref TEXT, enabled INTEGER NOT NULL DEFAULT 1, checked_at INTEGER, error TEXT NOT NULL DEFAULT '');
CREATE TABLE tools (connection TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, input_schema TEXT NOT NULL, hash TEXT NOT NULL, approved_hash TEXT, policy TEXT NOT NULL DEFAULT 'ask', dangerous INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (connection, name)) WITHOUT ROWID;
CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, access_client_id TEXT, rules TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, expires_at INTEGER, used_at INTEGER);
CREATE TABLE approvals (id TEXT PRIMARY KEY, profile TEXT NOT NULL, connection TEXT NOT NULL, tool TEXT NOT NULL, args TEXT NOT NULL, args_hash TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, decided_at INTEGER);
CREATE TABLE tool_calls (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, profile TEXT NOT NULL, connection TEXT NOT NULL, tool TEXT NOT NULL, outcome TEXT NOT NULL, ms INTEGER NOT NULL, bytes INTEGER NOT NULL);
CREATE TABLE skills (name TEXT PRIMARY KEY, description TEXT NOT NULL, path TEXT NOT NULL, commit_sha TEXT NOT NULL, hash TEXT NOT NULL, profiles TEXT NOT NULL DEFAULT '[]', indexed_at INTEGER NOT NULL);
CREATE TABLE skill_installs (host TEXT NOT NULL, agent TEXT NOT NULL, skill TEXT NOT NULL, hash TEXT NOT NULL, seen_at INTEGER NOT NULL, PRIMARY KEY (host, agent, skill)) WITHOUT ROWID;
```

`tool_calls` keeps 30 days and never stores arguments or results. Approval arguments may contain private text, so they
are deleted 24 hours after the decision; the audit log keeps only their hash. Changes and approvals go to the
hash-chained audit log; ordinary read calls do not, to keep it readable.

### 4.8 Skills

- **A private GitHub repository is the source of truth**, one folder per skill with `SKILL.md`. That gives history, review
  and rollback for free. Orbit indexes it with a token limited to Contents: Read on that one repository.
- Agents read skills through the `skills` tool, or as files on disk through sync.
- Sync is a command you run on a machine: `orbit skills sync --dry-run`, then without the flag. It shows a diff, writes
  only folders it manages, and never overwrites a locally edited skill without asking.
- Known folders, from Studio's scanner: `~/.claude/skills`, `~/.agents/skills`, `~/.hermes/skills` and Gemini's
  `config/skills`. To confirm: which of these Muse, agy and DSH read.
- The page shows a grid of skills by agent and machine: in sync, outdated, edited locally, missing.
- A skill is instructions to an agent with your access. New or changed skills show their full diff, and any scripts
  inside, before they can be synced.

### 4.9 Code mode

`execute` lets an agent run one short program over many tools instead of many round trips. It runs in a Cloudflare
Dynamic Worker with no network access; its only exit is the same policy check as `call`.

- Needs Workers Paid: $5 a month, including 1,000 Dynamic Workers a month, then $0.002 each per day.
- Each new program counts as one. 100 programs a day is about 3,000 a month, so roughly **$4 on top of the $5**.
- Limits: 100 tool calls and 60 seconds per program. An "ask" tool stops the program and returns the approval; Orbit does
  not try to resume a half-finished program.

### 4.10 Screens

**Connections** (state, tools, last call, token expiry), **Tools** (search, policy, review changed), **Agents** (profile,
allowed tools, copy-ready setup command, revoke), **Approvals** (also in Attention), **Skills**. The setup command shows
the token once.

## 5. Bitwarden

### 5.1 What Bitwarden allows

| Route | Checked result | Use |
|---|---|---|
| Public API | Teams and Enterprise only, and it cannot manage vault items | No |
| CLI (`bw`, `bw serve`) | Reads the vault after you unlock it, on your machine. `bw serve` binds to localhost and has no login of its own | Yes, locally, plain CLI only |
| Official MCP server | Can return passwords and TOTP codes. Bitwarden strongly recommends a local LLM with it | **Never connect it to the hub** |
| Agent Access SDK | Approval per credential, a promising design, but "very early alpha" and for sample data only | Watch |
| Secrets Manager | Separate product with an official GitHub Action. Free: 2 users, 3 projects, 3 machine accounts | Yes, for deploy secrets |

### 5.2 What Orbit does

**A. Password health.** A small command on your Mac, `orbit-vault`:

1. You unlock Bitwarden in your own terminal.
2. It reads the items in memory and counts: total logins, reused, weak, older than one year, no TOTP stored, plain
   `http://` addresses.
3. It pushes **only those numbers** and the time. The endpoint accepts fixed integer fields and rejects anything else,
   so names, sites and usernames cannot arrive even by mistake.
4. It locks the vault again. Nothing is written to disk.

Orbit shows the trend and warns when the last check is older than 30 days. The list of affected items is printed only in
your terminal. An optional flag checks for leaked passwords with the Have I Been Pwned range API, which receives 5
characters of a hash; it is off by default.

**B. Links.** Renewals, MCP connections and tokens get an optional "Open in Bitwarden" link. You paste the address of the
item from the web vault. Orbit accepts only Bitwarden's own hosts (or your own server, if you name it), and the address
contains only an item id. Opening it still needs your Bitwarden login.

**C. Deploy secrets (optional).** The deploy workflow reads its Cloudflare token from Secrets Manager with
`bitwarden/sm-action`, pinned to a commit. GitHub then holds one machine token instead of each secret, and rotation
happens in one place. The cost is one more dependency in the deploy path, so this is worth it only once several
repositories share secrets.

### 5.3 What Orbit will not do

Show, search, copy or fill passwords. Orbit is a web app reachable from the internet. If it could read the vault, one
bug or one stolen session would expose every account you own. Bitwarden's own apps already do this well.

To confirm: bitwarden.com, bitwarden.eu or your own server; and that you use a personal vault.

## 6. Security

| Risk | Answer |
|---|---|
| Stolen agent token | Needs the Access service token too; scoped to one profile; expires; one-click revoke |
| Prompt injection through tool results | Results are data; policy is enforced outside the agent; write tools ask |
| Server changes a tool after approval | Hash pinning and review |
| Worker used to reach internal addresses | HTTPS only, public hosts only, saved origin only, no redirects |
| Credential leaks into logs | Never logged; masked in results; error text comes from fixed codes |
| Copy of the database leaks | Credentials are ciphertext; tokens are hashes; no vault data exists |
| Approval reused or changed | Single use, 15 minutes, bound to the argument hash |
| Orbit itself is compromised | Read-only upstream tokens by default; hub kill switch; no Bitwarden access, no shell |

Tests required before merge: wrong profile, disabled connection, changed tool hash, expired and replayed approval,
approval with altered arguments, redirect to another host, wrong token scope, ciphertext moved between rows, a vault push
with an extra field, and an audit entry for every change.

**Found while reading your repositories, worth a look outside this plan:**

- The Caddyfile in `vps-infra` proxies the root domain and `www` to the Syncthing admin port. If those names still
  reach the VPS, the Syncthing login page is public. I read only the config and did not test the live site.
- Social Vault has one API key with full write access. A read-only key helps even without the hub.

## 7. Delivery

Each phase ships on its own, behind its module switch, with tests and both languages.

| Phase | Pull requests | Done when |
|---|---|---|
| **1. Apps** | (a) migration, token scopes, probe step, module reads, API. (b) Apps page, hub widget. (c) agent units and timers. (d) detail page with bklit | A stopped app shows as down within 4 minutes with the right cause, a removed Caddy route shows as a route problem, and a silent agent never shows as up |
| **2. Alerts** | Telegram for down, recovered, stale IDX data and failed backup, with grouping and quiet hours. `orbit-watch` on the VPS for Orbit itself | One outage sends one message and one recovery |
| **3. MCP hub** | (a) encryption, connections, tool sync, policy, and their page: **built**. (b) `/mcp/<agent>` with `search`, `describe`, `call`, and agents with their call history on the page: **built**. (c) approvals and `resume`, with their page: **built**. (d) built-in Orbit tools | Claude lists Studio boards through Orbit, a write waits for you, and revoking works on the next call |
| **4. Skills and OAuth** | Skills index and page, `orbit skills sync`, OAuth connections, Social Vault MCP over HTTP (in its repository) | A skill edit reaches two agents after one reviewed sync |
| **5. Bitwarden and more sources** | `orbit-vault`, links, OpenAPI import, short catalog, 9Router usage charts | Counts appear, and a test proves names cannot be sent |
| **6. Code mode** | Workers Paid, `execute`, limits | One program uses three tools and an "ask" tool still waits for you |

### Setup only you can do

| Phase | Step | Where the secret lives |
|---|---|---|
| 1 | Create an agent token with the `services` scope and list the units | `/etc/orbit/agent.env` (0600) |
| 2 | Create a Telegram bot for Orbit, or reuse the watchdog's | Worker secret |
| 3 | Generate `ORBIT_VAULT_KEY`; add an Access application for path `mcp` with one service token per agent; create a `read` token in Studio | Worker secret; each agent's own config; Orbit's connection form |
| 4 | Create the skills repository and a Contents: Read token | Worker secret |
| 5 | Install the Bitwarden CLI on the Mac; create a token with the `vault` scope | macOS Keychain |
| 6 | Turn on Workers Paid | none |

### Budgets

| Budget | Limit | Expected |
|---|---|---|
| Initial JS | 200 KB gzip | 183 KB with phase 1 |
| Chart chunk | 130 KB gzip | 108 KB with the area chart |
| Outgoing requests per run | 50 (Free) | Up to 12 probes; the Cloudflare hostname check drops from 40 to 30 |
| CPU per run | 10 ms (Free) | **Still unknown for MCP**: only the live Worker shows it. Read it in Workers > orbit > Logs after the first agent calls; if it does not fit, Workers Paid moves to phase 3 |
| D1 writes | 100,000 a day (Free) | About 7,500 new from probes, measured locally |
| Agent memory | 64 MB cap | Unchanged |

### To confirm before coding

1. Phase 1, still open after the build: the Notes hostname and route (its monitor starts paused); whether the old
   Switchyard still runs (no monitor for it); IDX holidays (its data may be two weekdays old before it counts as
   stale, so a longer holiday still raises an alert); that the sandboxed agent can read unit state on the VPS.
2. Phase 3: headers and protocol version for Muse, agy and DSH; MCP CPU use on the Free plan.
3. Phase 5: Bitwarden region and account type; the installed 9Router version.

### Not in this plan

Office systems (still waiting for written permission), restart and SSH actions, public status page, automatic fixes,
stock orders, job applications, sending email.

## 8. Sources

- Executor: [site](https://executor.sh/home), [repository](https://github.com/UsefulSoftwareCo/executor) at `9e372c4`
  (docs for tools and approvals, approval modes, scoped connections, credentials, self-host)
- bklit: [components](https://bklit.com/docs/components), [npm package](https://bklit.com/docs/npm-package); sizes
  measured with a Vite production build, React excluded
- MCP on Workers: [stateless protocol](https://blog.cloudflare.com/mcp-v2/),
  [MCP portals](https://developers.cloudflare.com/cloudflare-one/access-controls/ai-controls/mcp-portals/),
  [Managed OAuth](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/)
- Limits and prices: [Workers](https://developers.cloudflare.com/workers/platform/limits/),
  [D1](https://developers.cloudflare.com/d1/platform/pricing/),
  [Dynamic Workers](https://developers.cloudflare.com/dynamic-workers/pricing)
- Bitwarden: [Public API](https://bitwarden.com/help/public-api/), [APIs](https://bitwarden.com/help/bitwarden-apis/),
  [MCP server](https://bitwarden.com/blog/bitwarden-mcp-server/),
  [Agent Access SDK](https://bitwarden.com/blog/introducing-agent-access-sdk/),
  [Secrets Manager plans](https://bitwarden.com/help/secrets-manager-plans),
  [GitHub Action](https://bitwarden.com/help/github-actions-integration/),
  [item links](https://bitwarden.com/help/link-to-an-item/)
- [9Router](https://github.com/decolua/9router) at `e6214d7`, and your own repositories at their default branch
