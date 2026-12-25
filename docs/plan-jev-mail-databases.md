# Orbit plan: Jev, Email, Notification center, Databases

Status: proposal, 2026-12-25. Nothing here is built. Words with capitals are defined in [GLOSSARY.md](../GLOSSARY.md).

"Checked" means read in the code or in official docs on 2026-12-25. "To verify" means it must be tried with a real account
before code depends on it.

## 1. Decisions

| # | Decision |
|---|---|
| 1 | Jev logs and usage cover calls made through Orbit: its own features and agents over MCP. No gateway for other apps. |
| 2 | Jev classification of mail is a switch, **off** by default. Rules decide first; Jev answers below 0.8 go to Needs Review. |
| 3 | When on, Jev gets sender, subject and snippet, never a body. |
| 4 | Database pages show metrics and health only ([ADR 0003](adr/0003-database-rows-are-copied-never-shown.md)). |
| 5 | Email may include the office account, as a Work Account ([ADR 0001](adr/0001-work-mail-metadata-only.md)). |
| 6 | Personal mail keeps sender, subject, snippet, labels and Classification for 90 days; bodies are never saved. |
| 7 | Notices have five categories: Security, System, Email, Data, Agents. Only Urgent mail makes a Notice; only Urgent mail and critical items go to Telegram. |
| 8 | Order: foundation, Jev, Email and Notices, Databases. One small PR at a time. |

Assumed: the office mailbox is Google Workspace. Another provider needs its own connector, which is not planned here.

## 2. Findings that change the design

| Finding | Effect |
|---|---|
| **The cron is already over its capacity.** `Registry.tick` runs one normal source a minute (60 an hour). The configured intervals ask for 66 an hour, 96 when T3 Code has projects, before views. | Every new Source would make all data older. Fix first (3.1). |
| **Initial JS is 198.5 of 200 KB.** Measured with `pnpm build`. | A bell in the top bar and three menu entries do not fit. Free room first (3.3). |
| **TypeSafe has no usage or log API.** Its docs list `POST /v1/systemone` and `GET /v1/models`. | Orbit's own log is the only source of usage numbers. |
| **Jev does not write text.** It answers `choice`, `score` and `noul`. | "Summary" is extractive and made by rules (5.4). |
| **Orbit's own database is D1**, not Turso. | The Databases page lists Orbit under Cloudflare. |
| **The Usage page already charts D1, R2 and Durable Objects.** | One owner per number (6.5), so two pages never disagree. |
| **Google ends sign-ins after 7 days while an OAuth app is in Testing.** | Publish the app ("In production") before mail sync. Unverified apps show a warning and allow 100 users, which is fine for one person. |
| **A D1 Read token can run SELECT** (one user's test, not documented). | Orbit asks for no D1 permission. |

## 3. Foundation (phase 0)

### 3.1 Scheduler with a budget

Each Source declares `cost`, the most subrequests one run may make. A tick takes the most overdue Sources until the next one
would pass the limit of 50 subrequests (minus probes and Alert sending), at most 3. A Source that is late by more than two
intervals is shown as delayed in Settings > Sources.

The Free plan allows 10 ms CPU per cron run. Waiting for the network does not count, parsing does. **To verify:** CPU time of
a tick with 3 Sources in the Cloudflare dashboard before the limit of 3 is kept. Workers Paid stays not approved.

### 3.2 Cut-off and isolation

"The modules overlap" means two or more of them call the same Upstream. A Cut-off therefore belongs to the Upstream, not to a
Module: `cf-api`, `cf-graphql`, `turso`, `typesafe`, `gmail:<account>`, `github`, `telegram`.

```
closed ──3 failures in a row──► cut off ──wait──► one trial call ──ok──► closed
   ▲                              ▲                     │ fails
   └──────── "Try now" ok ────────┘◄────────────────────┘  wait grows: 5 min, 15 min, 1 h, 6 h
```

- 401 and 403 cut off at once, with "needs a new key or sign-in" and a link to the fix. No automatic retry.
- 429 waits as long as the service asks.
- The owner can cut off any Upstream by hand and bring it back.
- While cut off, widgets keep the last data with its age and a "cut off" badge. Nothing is shown as live.
- One outage makes one Notice, naming every affected page, not one per Module.
- A Source that throws never stops the others, and each page has its own error boundary, so one broken page leaves the
  shell, the bell and Cmd+K working.

The three levels of "off" stay distinct:

| Level | What stops | Who |
|---|---|---|
| Module switch | Page, Sources, tools | Owner |
| Feature switch (Jev classification, one Mail Account) | That feature | Owner |
| Cut-off | Calls to one Upstream | Orbit or owner |

Table `upstreams(id, state, failures, reason, since, retry_at, by)`. API: `GET /api/upstreams`,
`POST /api/upstreams/:id/{cut,try}` (audited).

### 3.3 Room in the first load

Move page words and Hub-only code out of the initial chunk, as the `*.en.ts` files already do. Target: **185 KB or less**
before phase 1. The budget script stays the guard. All new pages, charts and the notice panel load lazily.

## 4. Jev (phase 1)

### 4.1 One client

`worker/src/jev.ts` is the only code that calls TypeSafe.

- `POST https://api.typesafe.ai/v1/systemone`, key in the Worker secret `ORBIT_JEV_KEY`.
- Model pinned to `jev-1.16.0` (long-term support, at least 24 months from 2026-12-16). Not `jev-latest`, which moves.
- Every call names its `caller` and `feature`, passes the daily cap, the Cut-off and the Module switch.
- Price (checked): $0.042 per million input tokens, output free; 1.16 is half price until 2026-12-31.
- **To verify:** real rate limits (shown only in the TypeSafe console).

Privacy: TypeSafe says it does not train on requests. The default retention period is not published and zero data retention
is for enterprise customers. Treat everything sent to Jev as stored by them.

### 4.2 Log

```sql
CREATE TABLE jev_calls (id INTEGER PRIMARY KEY, at INTEGER, caller TEXT, feature TEXT, model TEXT,
  questions INTEGER, tokens_in INTEGER, tokens_out INTEGER, ms INTEGER, outcome TEXT,
  answers TEXT, confidence_min REAL);
CREATE TABLE jev_days (day TEXT, feature TEXT, calls INTEGER, errors INTEGER, tokens_in INTEGER,
  low_confidence INTEGER, latency TEXT, PRIMARY KEY (day, feature));
```

The text that was judged (`state`) is **never** stored. Rows are kept 30 days, days 13 months.

### 4.3 Page `/jev`

| Tab | Shows |
|---|---|
| Overview | Calls, tokens, estimated cost and p95 for today and 30 days; share below 0.8; errors by code; daily cap meter |
| Log | Filter by feature, caller, outcome, confidence; a row opens answers and probabilities |
| Playground | Type a text and questions (choice, score, yes/no), see probabilities as bars and what the call cost. Nothing is saved |
| Settings | Daily call cap, daily token cap, low-confidence line (default 0.8), key status and model check via `GET /v1/models` |

Numbers are labelled "counted by Orbit" with a link to the TypeSafe console, which is the bill.

### 4.4 Jev over MCP

Added to `orbit://self`, so hub rules, approvals, history and agent kill switches apply.

| Tool | Does | Default |
|---|---|---|
| `jev_decide` | Questions about a text given by the agent | Ask. Owner may set Allow |
| `jev_usage` | Totals and caps | Allow (read only) |

Limits: state up to 8,000 characters, 10 questions a call, a per-agent share of the daily cap. An agent can send its own text
only; there is no tool that reads mail and passes it to Jev.

## 5. Email (phase 2)

### 5.1 Accounts

A Mail Account is a Gmail connection of the MCP hub plus a kind. Adding another mailbox is "Add app > Gmail" once more and
choosing **Personal** or **Work** (the choice has no default). Scope stays `gmail.readonly`, so Google itself refuses to send
or change anything. Before the first Work sign-in Orbit shows what will be stored and that a company administrator may see or
block the app.

IMAP and Microsoft are not in this plan. The mail code talks to a small `MailReader` interface (`list`, `open`), so they can be
added without touching rules or pages.

### 5.2 Reading

The module calls exactly two tools, `search_threads` and `get_thread`, only after the owner approved them in the hub.

- Sync every 5 minutes per account: `search_threads` with `after:<last sync - overlap>`, summary view, 50 a page.
- Open: `get_thread` as plain text, straight to the browser, never stored or cached. No HTML, no remote images, no
  attachment download; links are shown with their real host and do not open by a single tap.
- First sync: the last 14 days.
- Agents get no mail tools from this module.

```sql
CREATE TABLE mail_accounts (connection TEXT PRIMARY KEY, kind TEXT CHECK (kind IN ('personal','work')),
  jev INTEGER DEFAULT 0, synced_at INTEGER);
CREATE TABLE mails (account TEXT, thread TEXT, at INTEGER, sealed TEXT, -- sender, subject, snippet: AES-GCM
  unread INTEGER, category TEXT, level TEXT, reason TEXT, confidence REAL, done INTEGER DEFAULT 0,
  PRIMARY KEY (account, thread));
CREATE TABLE mail_rules (id INTEGER PRIMARY KEY, position INTEGER, field TEXT, op TEXT, value TEXT,
  category TEXT, level TEXT, account TEXT, hits INTEGER DEFAULT 0);
```

For a Work Account `sealed` holds sender and subject only. A database check in tests proves no snippet or body is written.

Before anything is stored or sent to Jev, one-time codes, password reset links and tokens in the text are masked.

### 5.3 Classification without an agent

```
your rules ──► built-in rules ──► Jev (switch on, personal only) ≥ 0.8 ──► Needs Review
```

- Category: Security, Money, Dev, Personal, Newsletter, Promotion, Social, Other.
- Level: Urgent, Important, Normal, Low.
- Built-in rules use Gmail's own labels (promotions, social, updates, important), known senders (GitHub, Cloudflare, Google
  security, banks the owner adds) and words in Indonesian and English (due date, `jatuh tempo`, expires, sign-in).
- Each row has a **why** chip: the rule that matched, or "Jev 0.91".
- Correcting a row offers "always do this for this sender / domain", which creates a rule. A rule shows how often it matched
  and can be tried on the last 90 days before saving.
- A sender name can be faked and a mail can contain text written to push Jev. The result only sorts and notifies; it never
  acts. Unknown senders cannot become Urgent through Jev alone.

### 5.4 Summaries

Made at display time from stored fields, without a language model:

- **Per mail:** subject plus facts picked by patterns: amount, date, repository, host, code present (masked).
- **Daily digest:** counts per category and account, the Urgent and Important ones, senders that are new, what waits for review.
- **Suggestions**, never applied by themselves: "add to Renewals" for a detected due date, "add a card" for a review request.

Later, a language model through 9Router could write prose summaries. That is a separate decision, not part of this plan.

### 5.5 Page `/mail`

```
┌ Mail ─ All · Personal · Work ─────────────── synced 2 min ago ┐
│ Today  3 urgent · 5 important · 2 to review      [Digest]     │
├ Levels ┬ list ───────────────────────────┬ reading ───────────┤
│ Urgent │ ● GitHub   Security alert  why▸ │ fetched now,       │
│ Import.│ ● Bank     Jatuh tempo 28/12    │ not saved          │
│ Review │   Vercel   Deploy failed        │                    │
│ …      │                                 │ [Open in Gmail]    │
└────────┴─────────────────────────────────┴────────────────────┘
```

- Keys: `j`/`k` move, `Enter` open, `e` done in Orbit (Gmail is not changed, and the hint says so), `l` set level, `c` set category.
- Phone: one column; reading is a sheet.
- States: not set up (with the steps), first sync, empty, stale, cut off, sign-in ended.
- Work rows carry a "Work" mark in every list, including Cmd+K.

## 6. Notification center (phase 2, last PR)

A bell in the top bar with an unread count. The panel loads on first use.

- Tabs: All, Security, System, Email, Data, Agents. Each shows "open now" (Attention Items) above "happened" (Notices).
- A repeat of the same thing raises a counter on one row.
- Row actions: open the page, snooze (existing snooze), mark read, mute this kind.
- Per category: show in bell, send to Telegram. Existing quiet hours and daily summary apply.
- A Telegram Alert about work mail says only "1 urgent work mail", with no sender or subject.
- Read state is stored on the server, so phone and laptop agree. Notices are kept 30 days.

```sql
CREATE TABLE notices (id INTEGER PRIMARY KEY, at INTEGER, category TEXT, module TEXT, level TEXT,
  code TEXT, params TEXT, key TEXT, times INTEGER DEFAULT 1, href TEXT, read_at INTEGER);
```

`Module` gains one optional field, `category`, so a new Module appears in the bell without changes to the shell.

## 7. Databases (phase 3)

### 7.1 Providers

| Provider | Stores | Read with | Cost per refresh |
|---|---|---|---|
| Cloudflare | D1, R2, Durable Objects, KV | Existing analytics token (Account Analytics: Read) | Shared with Usage |
| Turso | Databases and groups of the organization | `ORBIT_TURSO_TOKEN`, scope `read`, limited to the organization; `ORBIT_TURSO_ORG` | 1 list + 1 organization usage call for all databases |
| Custom | libSQL over HTTPS | A database token per server, sealed like MCP credentials | 1 per database, every 15 min |

Turso endpoints (checked in docs): `GET /v1/organizations/{org}/databases`, `GET …/usage` (organization and per database:
rows read and written, storage, bytes synced, plan allowance), `GET …/databases/{db}/stats` (top statements).
**To verify:** that a `read` token may call all of them; KV dataset names in Cloudflare analytics.

Custom accepts only public HTTPS addresses (the existing `publicUrl` check) and refuses office hosts. Postgres and MySQL are
later work: a Worker would need Hyperdrive or a socket driver.

### 7.2 What you see

**Overview** `/databases`: one row per Database across providers: provider, used by, size, reads and writes with a 14-day
sparkline, health, last data. Sort and filter; totals per provider; a meter for each plan allowance.

**One Database** `/databases/:id`:

| Block | Content |
|---|---|
| Header | Health, provider, region or group, used by (links to Apps), source and age |
| Traffic | Rows read and written per day, 24 h / 7 d / 30 d / 1 y, with the plan limit as a line |
| Storage | Size over time and "full in about N days" (reuses `forecast.ts`) |
| Statements | Most rows read and written, with read/returned ratio and a "likely missing index" hint. Text as the provider reports it, no parameters |
| Events | Outages, spikes, limit warnings, Cut-offs |

**Used by** is chosen by the owner from the Apps list (Orbit, CPNS, …). The Hub graph gets database nodes with a `depends-on`
edge from each app.

### 7.3 Adding databases

- Turso databases appear by themselves.
- D1: paste the output of `wrangler d1 list` once; Orbit takes ids and names. An unknown id shows with its id and a "name it" action.
- Custom: name, address, token, then a test that shows exactly which statements Orbit will run. Adding needs a recent passkey.

### 7.4 Attention Items

| Item | Default |
|---|---|
| Plan allowance used | 70% warning, 90% critical |
| Reads or writes far above the 14-day median | 3 times and above a floor |
| Reads or writes blocked (Turso `block_reads`, `block_writes`) | critical |
| Delete protection off | warning, per database |
| No reads or writes for 30 days | hint: unused? |
| Storage full within 30 days | warning |

Backup freshness is shown only where Orbit really knows it; otherwise "no backup information".

### 7.5 One owner per number

Databases owns numbers **per database**. Usage keeps **account-wide** limits and links to Databases for the breakdown.
Cloudflare keeps the list of buckets and Workers. Both read the same `usage_days` rows for Cloudflare, so they cannot differ,
and Alerts about one database come from Databases only.

```sql
CREATE TABLE databases (id TEXT PRIMARY KEY, provider TEXT, kind TEXT, name TEXT, meta TEXT, apps TEXT, hidden INTEGER DEFAULT 0);
CREATE TABLE database_days (db TEXT, day TEXT, data TEXT, PRIMARY KEY (db, day));
```

Turso usage defaults to the month to date, so Orbit asks with `from` and `to` for each day.

## 8. Across all three

- **Cmd+K:** jump to a database or Mail Account; "cut off Jev", "sync mail now", "open digest". Mail text is not indexed.
- **Hub:** widgets for Jev today, mail needing you, database health; nodes and edges for mail accounts and databases.
- **Language and UI:** English and Indonesian, no native controls, both enforced by the existing lint test.
- **Permissions:** every page needs the passkey session; adding an account or database, and switching Jev on for mail, need a
  recent passkey; all are audited.
- **Emergency button:** also cuts off `typesafe` and mail sync.

## 9. Delivery

| PR | Content | Done when |
|---|---|---|
| 0a | Scheduler budget | A test with 12 Sources shows none later than 2 intervals |
| 0b | Cut-off per Upstream, shown in Settings > Sources | Tests for open, trial, 401, 429, manual |
| 0c | First load at 185 KB or less | Build prints it |
| 1a | Jev client, log, caps, `/jev` overview and log | Cap and "state is never stored" tests; one real call |
| 1b | Playground, `jev_decide`, `jev_usage` | Agent without approval is refused; kill switch test |
| 2a | Mail Accounts, sync, list, reading | Work row holds no snippet; body never written; only 2 tools callable |
| 2b | Rules, levels, digest, Jev switch | Jev never called for Work or when off; masking tests |
| 2c | Notices, bell, Telegram per category | Work Alert carries no subject |
| 3a | Databases for Cloudflare | Totals equal the Usage page |
| 3b | Turso | Works with a `read` token |
| 3c | Custom libSQL, forecasts, Hub graph | Only listed statements are sent |

Each PR is merged only on the owner's yes.

## 10. What you set up (never paste secrets in chat)

| When | What | Where |
|---|---|---|
| 1a | TypeSafe API key | `npx wrangler secret put ORBIT_JEV_KEY` |
| 2a | Google OAuth app published, then sign in per mailbox | Google Cloud console; Orbit > MCP hub |
| 3a | `wrangler d1 list` output (names and ids, no secrets) | Orbit > Databases > Add |
| 3b | Turso token with scope `read` for your organization | `npx wrangler secret put ORBIT_TURSO_TOKEN` |

## 11. Risks

| Risk | Handling |
|---|---|
| Work mail in a personal Cloudflare account may break company policy | Owner's decision (ADR 0001); ask the company for permission; removing the account deletes its rows |
| Stolen Orbit session reads mail | Passkey and lock as today; bodies are fetched live, so revoking the Google sign-in ends access |
| D1 writes (100,000 a day on Free) | Upserts only on change; 200 mails a day is well under 1% |
| Gmail MCP server changes | Tool definitions are pinned by the hub; a change stops sync with a clear message |
| Jev cost | About $0.10 a month at 200 mails a day of 400 tokens each, if every one went to Jev; daily caps anyway |

## Sources

- TypeSafe: <https://docs.typesafe.ai/models>, <https://docs.typesafe.ai/llms-full.txt>, <https://docs.typesafe.ai/legal>
- Turso: <https://docs.turso.tech/api-reference/databases/list>, <https://docs.turso.tech/api-reference/organizations/usage>, <https://docs.turso.tech/api-reference/databases/stats>, <https://docs.turso.tech/api-reference/tokens/create>
- Gmail MCP: <https://developers.google.com/workspace/gmail/api/reference/mcp>
- Google OAuth audience: <https://support.google.com/cloud/answer/15549945>
- Workers limits: <https://developers.cloudflare.com/workers/platform/limits/>
- D1 Read and SELECT: <https://community.cloudflare.com/t/can-the-d1-query-api-return-http-400-code-7500-when-d1-read-blocks-a-write/979966>
