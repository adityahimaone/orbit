# One Orbit address for every MCP server you have

Plan for the MCP hub, 2026-12-24. Approved by adit the same day. It replaces parts of section 4 in `plan.md`.

Labels used below: **Built** is in Orbit today. **Tested** was tried in a throwaway prototype. **Checked** was read in source
code or official docs. **To confirm** must be tested before code depends on it.

## 1. The idea

You add Orbit once to each agent. Behind that one address sits every MCP server you own or use, wherever it runs:

```
Claude Code ─┐                                      ┌─ public HTTPS ......... Switchyard Studio, DeepWiki
Muse ────────┤                                      │
agy ─────────┼─ one address ─ ORBIT ────────────────┼─ sign-in (OAuth) ...... Linear, Notion, Sentry, Cloudflare
DSH ─────────┤   /mcp/<agent>  who may use it       │
claude.ai ───┘                 what needs your yes  ├─ Orbit Link: VPS ...... Social Vault, Notes
                               what happened        ├─ Orbit Link: MacBook .. local command servers, Chrome DevTools
                                                    ├─ Orbit Link: Windows .. local command servers
                                                    ├─ APIs without MCP ..... OpenAPI, GraphQL
                                                    └─ Orbit itself ......... devices, apps, renewals, skills
```

Today Orbit reaches only the first line, plus servers that take a fixed bearer token. The missing piece is
**Orbit Link**: a small program on each machine that connects out to Orbit and offers the servers on that machine. Without
it, "any MCP server" is not possible, because most local servers have no address at all.

**Success looks like this:** you run one command on the Mac, Orbit finds the servers in your agents' settings, you tick the
ones to share, and every agent can use them through one entry, with your rules and approvals applied.

### Decisions, both approved on 2026-12-24

| # | Question | Recommended | Why |
|---|---|---|---|
| 1 | May your machines keep an outgoing connection to Orbit, so agents can use their local MCP servers? | **Yes, VPS first, then Mac and Windows** | This changes your 18:38 decision, "public HTTPS only". No port opens, and Orbit can only use servers you allowed on that machine. Section 4 has the risks |
| 2 | Keep building in Orbit, or run Executor next to it? | **Keep building** | Section 3. My earlier reason was partly wrong, so I am asking again |

Nothing up to phase 7 is planned to need a paid plan. Code mode (phase 8) needs Workers Paid, and I will ask when we get there.

### Changed on 2026-12-24, 20:34: apps come first

adit showed their own Executor account and asked for almost the same. So signing in to apps moved ahead of Mac, Windows and import.

| Executor screen | Orbit |
|---|---|
| Apps, with linked accounts | MCP hub > Apps. Several accounts per app |
| App catalogue | MCP hub > Add app. 20 checked entries, and search in the official MCP registry |
| Connections, one address per agent | MCP hub > Agents |
| Accounts, OAuth clients | MCP hub > Accounts |
| Approvals | On top of every hub tab, and in the Hub's Attention list |
| Activity | MCP hub > Activity |
| Groups, billing | Left out, you are one person |

Checked with the services: Google runs official MCP servers for Workspace, but needs an OAuth client made by you. Figma only admits
apps it has approved, so it cannot be added; its desktop app may work through Orbit Link on the Mac. Vercel needs one public address. GitHub
needs a token. Instagram, WhatsApp, Spotify, LinkedIn and Facebook are in Executor through its own adapters for their APIs. In Orbit they
belong to phase 7, and writing there stays behind approval.

## 2. What existed before this plan

| Part | State |
|---|---|
| Add a server by HTTPS address, with no login or a bearer token | Built |
| Tokens encrypted and never shown again | Built |
| Rules per tool: allow, ask, block. A changed tool returns to review | Built |
| One address per agent with `search`, `describe`, `call`; own token, expiry, off switch, call history | Built |
| Approvals: exact input shown, 15 minutes unless set otherwise, works once, fresh passkey for dangerous tools, `resume` | Built |
| Everything else in this plan | Not built |

This is roughly the core of Executor for one kind of server. Nothing in it needs to be thrown away: every new kind of
server passes through the same rule check, approval, masking and log.

## 3. Brainstorm: five ways to get there

| Option | Reaches local servers? | Good | Bad |
|---|---|---|---|
| A. Executor as a Cloudflare Worker | **No** | OAuth, OpenAPI, GraphQL and code mode exist now | A second app with its own login, rules, secrets and log. Two places to approve |
| B. Executor on your Mac, exposed to other agents | Only the Mac's | Runs command servers now | Everything stops when the Mac sleeps |
| C. Cloudflare MCP portal | No | Managed, little code | Its docs describe no approval step |
| D. Executor behind Orbit as one server | Through B only | Fast breadth | Double rules, and approvals inside approvals |
| **E. Orbit plus Link** | **Yes, every machine** | One login, one approval queue, one log; devices and apps become tools too | We write and maintain it |

**A correction.** The current plan says self-hosting Executor means a Docker container on your 2 GB VPS. That is not the
whole story: its source also has a version that runs as one Cloudflare Worker with D1, R2 and Durable Objects, behind
Cloudflare Access. So the memory argument no longer holds.

E is still my recommendation for a different reason: **the Worker version of Executor cannot run local servers**, so you would
need something like Link in any case. Its vision document describes joining machines, but as a direction rather than a
finished feature. Once Link exists, Orbit has the hardest part and Executor adds mostly breadth.

What this costs you: Executor has about 6,800 lines of OAuth code plus 11,400 lines of tests. We will not match that in one step. We
use its test cases as a checklist, and reuse small parts with attribution (MIT licence).

**Way out:** if breadth matters more than expected, option A can be added to Orbit as one more connection later.

## 4. Orbit Link

### 4.1 How it works

```
agent ─ call ─ Orbit Worker ─ rules, approval ─ Durable Object "mac" ═ WebSocket opened by the Mac ═ orbit-link ─ server
```

1. `orbit-link` runs on the machine and opens one outgoing WebSocket to Orbit.
2. Orbit keeps one Durable Object per machine to hold that connection. Your browser, phone and agents never talk to the
   machine directly.
3. A call is checked by Orbit first. Only then does Orbit send "server `vault`, this MCP message" down the connection.
4. Link starts the server if needed, passes the message, and returns the answer. An idle server is stopped after 5 minutes.

Link handles three kinds of local server: a **command** (stdio), a **localhost or tailnet address**, and a **local socket**.

### 4.2 What the prototype showed

I built a 34-line version of both halves and ran it locally with the official MCP test server.

| Question | Result |
|---|---|
| Can the hub list and call tools of a command-only server? | Yes |
| Time added by the whole path | 9 to 15 ms on one machine. Real internet delay comes on top |
| Memory of the Go program | 10 MB, without the server it starts |
| Program size | 7.1 MB, one small dependency (`coder/websocket`) |
| Quiet for 70 seconds, then a call | Worked |
| A server name not on the machine's list | Refused by the machine |
| Machine disconnected | Immediate "offline", no waiting |

Not tested: the real Cloudflare network, sleep and wake on a Mac, Windows, and several calls at once.

### 4.3 Safety: assume Orbit itself was broken into

Link gives a web app a path to your machines, so it must stay safe even if Orbit is not.

| Rule | Effect |
|---|---|
| **Orbit can only name a server, never a command** | Commands, arguments, folders and environment live in a file on the machine. There is no message that means "run this" |
| Servers are added on the machine only | Orbit's page shows the command to copy. A stolen session cannot add one |
| The machine has its own block list per tool | A second lock that Orbit cannot open. Social Vault's write tools are blocked here |
| Secrets stay on the machine | macOS Keychain, Windows Credential Manager, or a 0600 file on the VPS. Orbit never receives them |
| Servers get a clean environment | Only listed variables, never your whole shell. Executor does the same |
| Pinned versions | `npx some-server` without an exact version is refused, so an update cannot slip in |
| Own identity per machine | A key pair made on the machine. You enter its public key in Orbit, which asks for your passkey |
| Off switches | `orbit-link stop` on the machine; one machine or all of Link in Orbit |

**What this does not solve.** A local MCP server runs with your user's rights. Link limits who may call it, not what it does
once running. On the VPS it runs as its own restricted system user. On the Mac and Windows there is no real sandbox in this
plan. So a shell server, a filesystem server on your home folder, and a browser server using your signed-in Chrome all
start as **dangerous**, which means a passkey for every call.

If the attacker controls Orbit, they can still use every tool the machine allows. Keep that list short.

### 4.4 As built

Code: `worker/src/link.ts` (Durable Object), `worker/src/machines.ts` (identity, routing, API), `internal/link` and
`cmd/orbit-link` (the program). Setup: "Orbit Link" in `docs/DEPLOY.md`.

- The connection uses `/api/agent/link`, so the Access application of the VPS agent covers it and no new one is needed.
- Each connection starts with an Ed25519 signature over Orbit's address and the time. A signature works once.
- Orbit may send only two things: list the tools of a server, or call one tool. Both name the server and a hash of how it is
  run. If the file on the machine changed, the machine refuses until you accept the change in Orbit, and its tools ask again.
- The machine lists the tools it shares. Others are never sent to Orbit and are refused when called.
- A connection that breaks during a call is reported as "may have run", not as offline. Link never repeats a call by itself.
- Link speaks the older protocol with a start handshake (2025) to local servers. A local server that only knows 2026-07-28
  does not work yet.
- Not yet: marking shell, file and browser servers as dangerous on their own, and the keychains of macOS and Windows. Both
  belong to phase 2.

### 4.5 When a machine is away

The Mac sleeps, so "offline" is normal. Orbit shows the state and when the machine was last seen. A call fails at once with a
clear message. **Calls are never queued for later:** a delete that runs three hours after you asked is worse than an error.

### 4.6 Cost

Quiet connections cost no running time on Cloudflare, by its pricing page. The Free plan allows 100,000 Durable Object requests and
13,000 GB-seconds a day, which is about 28 hours of calls in progress. To confirm: the CPU limit of a Durable Object on Free.
The docs name 30 seconds without a separate Free figure, while a normal Free Worker gets 10 ms.

## 5. Your servers

| Server | Where it is | How Orbit reaches it | Phase |
|---|---|---|---|
| Switchyard Studio (67 tools) | Public HTTPS | Already possible | Built |
| Social Vault (10 tools) | Command on the VPS; its key can also write | Link. Key stays on the VPS, write tools blocked there | 1 |
| Notes (braind) | Tailnet and a local socket | Link | 1 |
| Servers in Claude Code, agy, Muse and DSH settings | Mac, Windows, VPS | Import, then Link or direct | 2 |
| Linear, Notion, Sentry, Cloudflare and similar | Their own cloud | OAuth sign-in | 3 |
| Orbit | Built in | Direct, read only | 6 |
| 9Router, IDX | No MCP server found | IDX read-only tools later, never orders | 7 |

I can only see your repositories, not the settings on your machines. The importer in phase 2 makes the full list.

**Never connected, whatever the method:** GlazeClip, node-agent, any Bitwarden server, office systems (Taiga, GitLab), stock
orders, job applications and sending email. Link must not be installed on an office machine. Orbit blocks known addresses and
names; it cannot recognise every renamed server, so the last check is yours.

## 6. Everything Executor does, and what we do with it

| Executor | Orbit | Phase |
|---|---|---|
| One endpoint for all agents | Built, one address per agent | |
| Remote servers over Streamable HTTP | Built | |
| Older SSE servers | Built: tried when an address refuses the current transport | |
| Command (stdio) servers | **Better:** on every machine, not only the one Executor runs on | 1, 2 |
| Login: none, bearer | Built | |
| Login: API key in a header or address | Built (PR 13). A key in the address comes with a warning | |
| Login: OAuth with automatic registration | Built (PR 12) | |
| Company single sign-on | Skip, you are one person | |
| Paste an address and it detects the type | Built (PR 13). **Better:** also a command, `claude mcp add` or a JSON settings block | |
| Several accounts per service | Built (PR 12) | |
| Toolkits: a chosen set of tools per agent | Built (PR 13), as patterns per agent | |
| Rules with patterns such as `linear/*` | Built (PR 13). The strictest match wins. An allowed new tool that changes asks again | |
| Suggested rules from the server's own hints | Built (PR 13). It only selects the tools, you decide | |
| Health check, expired login | Built (PR 12), with Telegram alerts | |
| Approval in the browser and `resume` | Built (PR 10). **Better:** exact input, passkey, works once | |
| Approval inside the agent | Built as a link that opens the exact request. The agent can never approve its own call | |
| Direct mode, showing real tools instead of `search` and `call` | Built (PR 13), up to 40 tools per agent | |
| "Did you mean", short type descriptions, paging | Built (PR 13) | |
| Command line: `call`, `tools` | Built as `orbit-link tools`, `describe`, `call` and `resume` | |
| `skills` tool | Built: a library in Orbit, read as tools and offered as MCP prompts. `orbit-link skills` copies it to disk, and `orbit-link skills send` and `skills update` bring whole folders and their new versions in for your review | |
| Managing Executor through Executor | Read only. An agent may *propose* a change, which waits for you | 6 |
| OpenAPI, GraphQL | Built: you pick operations by hand, or paste named GraphQL queries | |
| Google and Microsoft presets | Calendar and Drive read only; no mail sending | 7 |
| Catalogue of integrations | Built (PR 12, 13): short checked list, plus search in the official MCP registry | |
| Code mode (`execute`) | Copy, on Cloudflare Dynamic Workers | 8 |
| Large results kept aside | Copy | 8 |
| Saved dashboards made by an agent | Saved views, made by you from a tool; an agent cannot make them yet | 9, built |
| Schedules | Built for tools that only read and that your rules allow without asking | 9, built |
| Webhooks, workflows, custom apps | Later, only when a real need appears | |
| 1Password, desktop app, teams, billing, SDK | Skip | |

### Where Orbit can go further

1. **Every machine is one hub.** An agent on Windows can use a server that exists only on the Mac.
2. **Orbit knows the machines.** "Social Vault is failing" can say "because the VPS has been offline since 14:02".
3. **One switch to clean up agents.** Import replaces many entries in each agent with one, keeps a backup, and can undo it.
4. **A full trail.** Who called what, which rule applied and which approval allowed it, in a log that shows tampering.
5. **Caution after untrusted text (built).** When an agent has just read a web page or an issue, its next write asks, even
   if normally allowed. This targets prompt injection directly.

## 7. How it feels to use

**Add a server.** One box accepts an HTTPS address, a command such as `npx -y @scope/server@1.2.0`, a JSON settings block, or an
OpenAPI address. Orbit answers in one line: "This is a command. It must run on one of your machines. Copy this to your Mac."

**Import.**

```
$ orbit-link import
Found 7 servers in 3 agents
  linear       https, OAuth       can connect directly
  vault        command            shared from this Mac
  context7     https, key         key goes into Orbit's form, not shown here
  bitwarden    command            blocked by your rules
```

It reads names, addresses and *which* secrets are needed. It never prints or sends secret values. Known places are
`~/.claude.json`, `.mcp.json`, `~/.cursor/mcp.json`, `~/.gemini/settings.json`, Antigravity's `mcp_config.json` and
`~/.codex/config.toml`. To confirm on your machines: these paths, and where Muse and DSH keep theirs.

**Screens.** The MCP hub is a group in the sidebar with its own pages (`/tools`, `/tools/agents` and so on): Connected apps, Agents, Accounts, Tools and rules, Skills, Views, Activity and Computers. Approvals wait on top of each and in the
Hub's Attention list.

## 8. How the parts are built

### 8.1 One shape for every source

Each kind of source implements two functions, `discover()` and `call()`. Rules, approvals, limits, masking and logging sit
above them and are written once:

```
source = https | link | openapi | graphql | orbit
hub.call → agent allowed? → toolkit → rule → approval → source.call → size limit → mask → log
```

A test runs the same permission checks against every kind, so a new source cannot skip one.

### 8.2 Data

`machines` is built in `worker/migrations/0008_machines.sql`. A shared server is an ordinary row in `connections` with an
address such as `link://vps/notes#<hash>`, so rules, approvals and history needed no change: approvals already pin the
address. Planned for later phases:

```sql
ALTER TABLE connections ADD COLUMN service TEXT NOT NULL DEFAULT '';
CREATE TABLE oauth_clients (issuer TEXT PRIMARY KEY, client_id TEXT NOT NULL, secret TEXT, nonce TEXT, key_id TEXT, method TEXT NOT NULL);
CREATE TABLE toolkits (id TEXT PRIMARY KEY, name TEXT NOT NULL, patterns TEXT NOT NULL);
CREATE TABLE rules (id TEXT PRIMARY KEY, pattern TEXT NOT NULL, action TEXT NOT NULL, toolkit TEXT);
```

### 8.3 New addresses

```
GET    /api/agent/link                WebSocket for a machine: Access service token and signature (built)
POST   /api/m/tools/machines          passkey; /:id/on, /:id/off, /:id/servers/:name, DELETE /:id (built)
POST   /api/m/tools/detect            what is this address, command or JSON?
/tools/callback                       page where a sign-in ends; it hands the code to the API with your session (built)
POST   /api/m/tools/connections/:id/sign-in   passkey; /sign-out, and /api/m/tools/sign-in/finish (built)
GET    /oauth/client.json             public description of Orbit as an OAuth client, off by default (built)
/connect/<agent>                      for claude.ai and other apps that sign in through a browser
```

### 8.4 OAuth to other services (built in phase 1b, `worker/src/oauth.ts`)

- Registration order: a public client description (CIMD), then automatic registration (DCR), then a client id you enter. The
  July 2026 protocol prefers the first and deprecates the second, but many servers still offer only the second.
- An owner's own client comes before all three when one is saved.
- `/oauth/client.json` is off by default. When on, it must be readable without Access, because the other service fetches it. It holds no secret. It will be the
  only public path.
- PKCE always; the issuer is checked; registrations are never reused for another issuer.
- Refresh tokens often change on use. One row in D1 acts as a lock so two calls cannot spoil each other's login.

### 8.5 claude.ai and ChatGPT (phase 5)

Cloudflare Access can act as the OAuth sign-in for such clients ("Managed OAuth", marked beta). It supports automatic
registration, which Claude also supports. The docs do not say whether it works next to service tokens on one application, so
these clients get their own path, `/connect/<agent>`.

One weakness to know: there you sign in as yourself, so Orbit recognises the agent by its address, not by a separate token. These
agents therefore start with read-only toolkits. To confirm: a real connection from claude.ai, and the same for ChatGPT.

### 8.6 Code mode (phase 8)

An agent writes one small program that uses many tools. It runs with no network, and its only exit is the rule check above.
Dynamic Workers need Workers Paid: $5 a month with 1,000 programs included, then $0.002 per program per day. About 100
programs a day is roughly $9 a month in total. When a tool needs approval, the program stops and starts again after your yes; it does
not continue halfway.

## 9. Risks

| Risk | Answer |
|---|---|
| Orbit is broken into and Link is abused | Section 4.3: named servers only, local block list, dangerous by default |
| A server's text tricks an agent | Rules sit outside the agent; writes ask; experiment 5 in section 6 |
| A harmful package | Exact versions, short catalogue. The registry is a search aid, not a guarantee; it is still a preview |
| Too many tools confuse the agent | Search first, toolkits, 40-tool limit in direct mode |
| Free plan CPU is too small | Measure after phase 1 on the live Worker before building more on it |
| Orbit is one point of failure | Agents keep a backup of their old settings, and `orbit-link import --undo` restores it |
| The project grows without end | Every phase is useful alone. Stopping after phase 3 already gives you "any MCP server" |

## 10. Delivery

| Phase | Pull requests | Done when |
|---|---|---|
| **0. Approvals** | **Built** | A write waits for your yes |
| **1. Link on the VPS** | **Built.** (a) machine identity, Durable Object, protocol, tests. (b) `orbit-link` with command, address and socket servers. (c) machine page and setup guide | Claude Code on the Mac searches your notes and Social Vault through Orbit; a write to Vault is refused by the VPS even when Orbit allows it |
| **1b. Apps** (new, next) | **Built.** Catalogue, browser sign-in with renewal, several accounts, new page layout, registry search | Notion or Gmail works after one sign-in and still works the next day |
| **2. Mac, Windows, import** | **Built, not yet run on your machines.** There is no undo, because import never changes another agent's settings. (a) background service and secret storage on both. (b) import with preview, backup and undo | Every server you have is listed, and each agent has one MCP entry |
| **3. Add anything** | **Built.** Detection, API keys, SSE | A pasted address, command or JSON block is recognised |
| **4. Order** | (a) accounts and toolkits. (b) pattern rules and suggestions. (c) health and alerts | Muse and Claude see different tools; an expired login sends one Telegram message |
| **5. More agents** | **Built.** claude.ai waits for a fix outside Orbit. (a) `/connect`. (b) direct mode and approval links. (c) `orbit call` | claude.ai on your phone reads a Studio board |
| **6. Orbit's own tools and skills** | **Built.** (a) nine read-only tools in `worker/src/builtin.ts`, and since the kanban, tools that change boards and cards (`worker/src/kanban-tools.ts`). (b) skill library, page and GitHub import | "Which app is down and why?" is answered from Orbit; one skill edit reaches two agents |
| **7. APIs and catalogue** | **Built.** Also with a browser sign-in, using your own OAuth client. (a) OpenAPI. (b) GraphQL. (c) registry search and presets | An API without MCP becomes three chosen tools |
| **8. Code mode** | After your yes to Workers Paid | One program uses three tools, and an "ask" tool still waits |
| **9. Views, schedules, caution mode** (built) | Each separately | A saved view shows its last result with its age, and runs on its schedule |

Phases 1 to 3 deliver your request. Bitwarden is built as `orbit-link vault` instead of a separate `orbit-vault`, so that it shares the setup and the Keychain; see `docs/DEPLOY.md`.

**What you do for phase 1:** install `orbit-link` on the VPS, list Notes and Social Vault in its file, and enter the machine's
public key in Orbit. The earlier setup in `docs/DEPLOY.md` step 6 (vault key and the Access application for `mcp`) is
needed first.

## 11. Still unknown

- Which MCP servers are set up on your Mac, Windows PC and VPS.
- Where Muse and DSH store MCP settings, and which protocol versions they speak.
- CPU use of the hub and a Durable Object on the Free plan.
- How quickly Link reconnects after a Mac wakes up.
- Whether Managed OAuth works with claude.ai and ChatGPT in practice.

## 12. Sources

Executor: its [repository](https://github.com/UsefulSoftwareCo/executor) (source of 1.4.0-beta.0, including `apps/host-cloudflare`,
`vision.md` and the MCP, OpenAPI and OAuth code) and [website](https://executor.sh/home).
MCP: [changes in 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/changelog.md),
[registry API](https://modelcontextprotocol.io/registry/registry-aggregators.md).
Cloudflare: [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing) and
[limits](https://developers.cloudflare.com/durable-objects/platform/limits),
[Workers limits](https://developers.cloudflare.com/workers/platform/limits/),
[Managed OAuth](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/),
[Dynamic Workers pricing](https://developers.cloudflare.com/dynamic-workers/pricing).
Claude: [connector authentication](https://claude.com/docs/connectors/building/authentication.md).
Agent settings paths: a [third-party list](https://cdn.jsdelivr.net/npm/@softspark/ai-toolkit@4.20.0/kb/reference/mcp-editor-compatibility.md), so they need checking.
Your servers: read from your repositories.

## 12. Trusted agents and the tools that run Orbit

An agent can be **trusted** (MCP hub, Agents, edit; giving it asks for the passkey, taking it back does not). It then runs every
tool of every connection that is switched on without approval, also unreviewed, changed and dangerous ones, and careful mode
does not slow it. What the owner blocked, by tool or by rule, and what is forbidden to every agent (vault secrets, sending mail,
orders, job applications) stays closed. Memory is still written by the owner's approval alone. An option keeps approval for
destructive tools; it is off. Switch off, expiry, token rotation, the rate limit and pause all work as for any agent, and every
call of a trusted agent goes in the audit chain with the names of its arguments.

The risk is plain: an agent that reads mail or web pages can be talked into a harmful call by what it reads, and nothing stops
it first.

Orbit's own server has tools that only a trusted agent sees: `agents_list`, `agent_set_enabled` (not itself), `rules_list`,
`rule_add` (only stricter), `approvals_list`, `approval_deny`, `notifications_list`, `notification_snooze`,
`desktop_computers` and `desktop_notify`. None of them gives trust, makes a token, removes a rule or says yes to an approval.
`today`, `today_mark` and `sync_status` are ordinary tools.
