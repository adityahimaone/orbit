# Orbit

Personal control plane. Apps, Devices, Cloudflare, GitHub, Renewal and a filterable Log. External systems are **read-only**; renewal dates are entered by hand.

Runs on Cloudflare: one Worker (UI + API, `worker/`), D1, and a cron trigger. A small agent on the
VPS (`cmd/orbit-agent`) pushes the Tailscale, Tailmon and systemd snapshots outward. A second one (`cmd/orbit-link`) shares MCP servers
that have no public address over an outgoing connection, held by a Durable Object. An app for the status bar of a Mac or Windows PC
(`desktop/`) uses that connection too: [docs/DESKTOP.md](docs/DESKTOP.md).

## Run locally with sample data

```sh
(cd web && pnpm install && pnpm build)
cd worker && pnpm install
printf 'ORBIT_ORIGIN=http://localhost:8790\nORBIT_DEV=1\nORBIT_DEMO=1\nORBIT_PIN_PEPPER=%s\nORBIT_VAULT_KEY=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .dev.vars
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
- Passkey session (12 h). Locks after 15 min without input; a PIN reopens it. On a new device the PIN lets you add a passkey for that device, which signs it in. Five wrong PINs remove the PIN and end the session they were typed in. Deleting a passkey or using Emergency removes the PIN too.
  Both times, a lock after leaving the tab, and how long a passkey login counts as recent are settings (Settings > Security).
  Safer values save at once; looser ones, the PIN and passkeys need a recent passkey login.
- Settings > Security > Passkey locks switches the passkey off per action (`worker/src/locks.ts`). Turning a lock on
  is free, turning one off needs a recent passkey login, and every change is in the audit log. Lockdown (also in the
  account menu) turns every lock on again and keeps your choices for afterwards. Always on: adding or removing a
  passkey, the PIN, the locks themselves, and saving `link.json`.
- Lock after leaving the tab: while this lock is on, visible tabs report every 15 s. "At once" is sent by the browser; if that message is lost, the
  Worker locks 45 s after the last report.
- Settings > Security > Emergency signs out every browser, pauses all agents, turns down waiting approvals, stops runs and closes
  terminals (`worker/src/emergency.ts`). It needs no passkey; letting agents go on does. Monitoring and alerts continue, and so do
  T3 Code threads that already run.
- Writes need a same-origin `Origin` header. Each module has a kill switch.
- The agent has its own Access application (service token) and its own revocable token. Its scopes
  (`devices`, `services`) say which snapshots it may write; it can read nothing.
- `link.json` of a computer can be edited from Orbit once that computer allows it. Each save is a passkey signature over the new
  text, checked on the computer (`internal/link/edit.go`), not only by the Worker.
- Audit log is hash-chained and append-only (`node scripts/admin.mjs verify`). Removal of the newest rows is not detectable yet.
- Tabs poll `/api/events` for a revision number every 30 s (15 s with the lock above), and read everything again when it moves
  or every two minutes. It moves for what should show at once, not for every new reading. There is no long-lived stream: it would
  spend the Worker CPU limit and need D1 polling anyway.

## Checks

```sh
(cd web && pnpm test && pnpm build)    # build fails above 200 KB initial JS (gzip)
(cd worker && pnpm check)              # typecheck, plus tests on a real local D1
go vet ./... && go test ./...
```

## UI

The design system lives in `web/src/theme.css` (tokens and component styles, dark and light) and `web/src/ui/`.
Type is Inter Tight and Geist Mono, served by Orbit itself. Colour carries meaning: blue is healthy or chosen,
amber and rust are trouble, grey is unknown. A card is a frame (`.card`) around a well (`.well`).

The Topology widget on the Hub draws what the modules know about each other: a module adds its part with
`topology` (`worker/src/topology.ts` puts them together), so a new module needs no change in the core.

`web/src/nav.ts` is the one list of pages. The sidebar, the phone menu, the breadcrumbs, the window title and
Cmd+K all read it, so a new page or child page is one entry there. Settings is one entry; its menu
is inside the page (`web/src/settings/menu.ts`). Every child page has its own address, such as
`/tools/agents` or `/settings/security/lock`; old `?tab=` addresses still work. The sidebar can be collapsed to icons
(it opens over the page on hover or keyboard focus) and resized by dragging or with the arrow keys.

The planet on the sign-in page and the Hub (`web/src/parts/Scene.tsx`) is plain WebGL without a library. On the Hub
it has one satellite for each device online and its glow turns rust when something is critical. It stops when hidden and
stands still with reduced motion.

Behaviour comes from [UI SDK](https://ui-sdk.dev) (`@ui-sdk/react`, headless, pinned beta); the looks are ours.

`web/src/lint.test.ts` fails CI when a component outside `web/src/ui/` writes a native control, table or
link, when anything uses a `title` tooltip, `alert`/`confirm`/`prompt` or a native date input, and when a
component holds hardcoded words. Plain `<form>`, `<canvas>`, `<svg>`, `<code>`, `<kbd>` and structural tags
are allowed: UI SDK has no equivalent that would add anything.

### Languages

English is the default, Indonesian the second. Strings live in `web/src/i18n/en.ts`; `id.ts` must have the
same keys or the type check fails. [i18next](https://www.i18next.com) core is used without its React
binding (about 14 KB gzip); Indonesian is a separate chunk. The choice is kept in the browser and on the
account (`/api/prefs`). The API returns error and attention **codes**, never sentences; the browser
translates them.

## Apps

Every minute the cron run checks the public address of each app (at most 12) and compares it with what the
agent says about its systemd unit. The two views together name the cause: app stopped, route broken, or VPS gone.
The rules are plain functions in `worker/src/probe.ts`: down after 3 failed checks, up after 2 good ones, a redirect
is a failure, and missing data is a gap that counts neither as up nor as down. Orbit only reads; it cannot restart anything.

Charts use [bklit](https://bklit.com) (`@bklit/ui`, pinned beta), imported only in `web/src/ui/charts.tsx` and
loaded when an app is opened. The build fails when that chunk passes 130 KB gzip.

## Kanban

`/kanban` holds your own boards and cards. The eight columns and the moves between them are the ones of Switchyard Studio
(`web/src/kanban.ts`, used by the page and the Worker): a card that moves **in steps** follows the order of a harness run, a
**free** card goes anywhere. A card that needs another one stays in Blocked until that one is done. A card in steps can
be worked on by Claude Code, Antigravity, Command Code or DeepSeek Harness on your own computer, through Orbit Link: model
and effort, skills and files, live steps, permission questions, checks, a branch per card reviewed file by file, commit and
push. A card can also be sent to T3 Code. The computer decides which folders and what a harness may
do there, see docs/DEPLOY.md, Runs. Agents reach the boards through the `orbit://self` server of the MCP hub (`kanban_*` tools): each tool
follows the hub's rules, each board says whether agents may change it, read it or not see it, and deleting always asks. Every change is in the card's history, and deletions are in the audit log. Deleting a board asks for a recent
passkey login. No office data belongs here.

**Import** copies boards from Switchyard Studio through its API (address and a `read` token, neither stored). Studio has to
be reachable over public https. Boards, cards or comments that name the office are left out, and running it again only adds
what is missing.

## T3 Code

`/t3code` lists the open threads of [T3 Code](https://t3.codes) on your computers and starts, messages and stops them.
It is an MCP server of the hub (`worker/src/modules/t3.ts` calls its tools), so Orbit Link, the tool rules and the kill switches
apply. Only projects you choose are read, titles and status are stored, messages are not. Starting and messaging need a recent
passkey login, full access is never asked for. Setup: [docs/DEPLOY.md](docs/DEPLOY.md), under T3 Code.

## Office

`/office` lists the companies you work for, one card each, with their work tools as plugins (Taiga and GitLab so far).
Those tools are only reachable over the office VPN, so a separate program on your Mac, `cmd/orbit-office`, reads your open
items while it is connected and pushes them. Titles and descriptions only leave it for a plugin where you allowed that. It
only reads; Orbit never writes back, no agent tool sees the items, and the database backup leaves them empty. **Up next**
puts what is late, due soon or waiting for your review on top. Deleting a company deletes everything it sent. A new plugin
is one entry in `web/src/office.ts` and one reader in `internal/office`. Setup: [docs/DEPLOY.md](docs/DEPLOY.md), Office.

## Proof

`/proof` shows when each feature last succeeded on your own computers and data: an agent call, a finished run, a synced
source, a sent alert. It only reads what the other modules recorded (`worker/src/modules/proof.ts`) and copies each
newest success to its own table four times a day, because some of those records are cleared after some weeks. "No record
yet" means Orbit holds none, not that the feature is broken. What Orbit can not see, such as the desktop cleaners or a
restore of a backup, you mark as worked or failed yourself. No agent tool can set a mark. A new feature is one line in
`web/src/proof.ts`, its query and its words.

## Log

`/logs` shows the audit chain together with source syncs, attention changes and proxied DNS changes.
Filters live in the address. Export covers the filtered rows, up to 5,000. The audit chain is permanent;
other events are kept for 30 days, unless you choose otherwise under Settings, Retention. A source that keeps succeeding is logged once an hour, not on every run.

## Not done yet

- Outbound notifications, R2 backup freshness and cost, Cloudflare analytics and WAF events: each needs
  new token permissions or a new outbound channel.
- Cold start is not checked in CI.
- Disk and memory numbers need Tailmon, which waits for a read-only Tailmon token. Without it those
  widgets say so.

## Security Center

Findings from your computers, repositories and accounts in one inbox, with what was and was not checked.
It never fixes anything by itself. Setup of the scanner and tokens: [docs/security.md](docs/security.md).

## Context and memory

Who you are and what agents have learned, as six files in the Obsidian vault (`worker/src/modules/context.ts`,
parser `web/src/context.ts`). Agents read it over MCP and can only suggest lines. See [docs/context.md](docs/context.md).

## Today

`/today` says what to do first and why, fits the rest into the free hours, keeps one queue of cards,
mail, pull requests, approvals and alerts, and shows what changed since the last look. The order
comes from fixed rules (`worker/src/today-engine.ts`), so it works without AI. A habit becomes a rule
only after the owner says yes, and no rule can hide something broken. Calendar is read only, through
the MCP hub. Jev is optional and only asked when a button is pressed.

Its Calendar tab (`web/src/parts/Calendar.tsx`) shows a day, a week or a month of meetings, due cards and
renewals, from data that is already stored. Days that were not read say so.

## Notifications on your devices

Web Push without a library or a third party account (`worker/src/webpush.ts`, `push.ts`, `web/public/sw.js`):
meetings that begin soon, urgent problems, approvals that wait and the morning message, also while Orbit is
closed. A module adds its own with `reminders`. Each message is encrypted for one browser; the browser maker's
push service sees Orbit's address and the time, not the words. Browser addresses are sealed at rest, and the
Emergency button or deleting a passkey removes them all.

## Jev, Mail, Databases and the bell

- Jev (`worker/src/jev.ts`): the one client for TypeSafe. Daily caps, a log without the judged text, MCP tools.
- Mail (`worker/src/modules/mail.ts`, `mail-rules.ts`): reads Gmail through the hub. Your rules, then built-in ones,
  then Jev if switched on for that mailbox. Bodies are fetched when opened and never stored.
- Databases (`worker/src/modules/databases.ts`): a tree by provider with metrics, health and row counts, never rows
  (docs/adr/0003). D1 backups to Turso are `worker/src/backup.ts`, run by the `BackupRunner` Durable Object.
- Bell (`worker/src/notices.ts`): "open now" is the attention list, "happened" is the `notices` table. A module picks
  its place with `category`. Never put secrets or mail text into a notice.
- Cut-off (`worker/src/upstreams.ts`): a service that refuses or keeps failing is left alone for a while. See
  Settings > Sources.

See [GLOSSARY.md](GLOSSARY.md) for the words.

## Settings

A setting is a definition in code (`choice(...)`, see `worker/src/settings.ts`) next to what it controls: the lock times are in
`worker/src/session.ts`, and a module lists its own under `settings`. D1 only holds values that differ from the default.

- Add: write the definition, its label and note in `web/src/i18n/settings.en.ts` and `settings.id.ts`, and its key in
  `worker/test/settings.test.ts`. The key `security.lock.idle` puts it on the page Security, Lock and session. Row, search,
  Cmd+K, reset and audit entry follow. No migration.
- Remove: delete the definition and move its key to `RETIRED` in the test. The type check finds code that still uses it. A stored
  value is ignored at once and deleted after 30 days.
- A page that is not a list of values (passkeys, sessions) is a panel in `web/src/settings/menu.ts`. So is a list of names
  (`names(...)`), such as the GitHub repositories to ignore.
- A module gets its own page with one `module(...)` line in `menu.ts`. A changed value of a module counts at once.
- A module with `settled` can send Telegram alerts and gets its switch under What to send by itself. It starts switched off,
  unless the module says `alerts: true`.
- `safer` says which end of the options is safest. Agents have no tool for settings.
