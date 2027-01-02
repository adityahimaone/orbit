# Deploy and cut over

```
browser ── Cloudflare Access ── Worker "orbit" (UI + API) ── D1
                                   ▲    └── cron: Cloudflare and GitHub APIs (read only)
VPS: orbit-agent ── Access service token + agent token ──┘   POST /api/agent/devices
```

The Worker never connects to the VPS or the tailnet. The VPS only pushes outward.

Examples use `orbit.example.com`. Run the `wrangler` and `node` commands in `worker/` on your own
machine (Node 22.18 or newer, `pnpm install`, then `npx wrangler login`). Secrets go only into the places
listed here, never into git or chat.

## What you have to fill in

| Name | Where | Value |
|---|---|---|
| `ORBIT_ORIGIN` | Worker secret | `https://orbit.example.com` |
| `ORBIT_ACCESS_TEAM_DOMAIN` | Worker secret | `https://<team>.cloudflareaccess.com` |
| `ORBIT_ACCESS_AUD` | Worker secret | AUD of the existing Access application (same value the VPS uses) |
| `ORBIT_ACCESS_AGENT_AUD` | Worker secret | AUD of the agent application (step 3) |
| `ORBIT_PIN_PEPPER` | Worker secret | `openssl rand -hex 32` (a new one is fine) |
| `ORBIT_IMPORTANT_NODES` | Worker secret, optional | tailnet hostnames whose outage is urgent |
| `ORBIT_EXTRA_HOSTS` | Worker secret, optional | extra hostnames to check |
| `ORBIT_ACCESS_MCP_AUD` | Worker secret, optional | AUD of the Access application for `/mcp` (step 6). Without it no agent gets in |
| `ORBIT_CF_TOKEN`, `ORBIT_CF_ACCOUNT_ID` | Worker secrets, optional | read-only API token: Zone, DNS, SSL and Certificates, Workers Scripts, Workers R2 Storage (all Read). Security Center also uses Zone Settings and Access: Audit Logs (Read) |
| `ORBIT_GITHUB_TOKEN` | Worker secret, optional | fine-grained, read only: Metadata, Pull requests, Actions, Dependabot alerts (see [security.md](security.md)) |
| `ORBIT_TELEGRAM_TOKEN`, `ORBIT_TELEGRAM_CHAT` | Worker secrets, optional | bot token and chat id for alerts (step 6) |
| `ORBIT_VAULT_KEY` | Worker secret, optional | `openssl rand -hex 32`; encrypts the tokens of MCP servers (step 6) |
| `CLOUDFLARE_API_TOKEN` | GitHub Actions secret | deploy token: Account > Workers Scripts: Edit, Account > D1: Edit |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub Actions secret | account ID |
| `ORBIT_D1_ID` | GitHub Actions **variable** | database id from step 1 |
| `ORBIT_URL`, `ORBIT_AGENT_TOKEN`, `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`, `ORBIT_TAILMON_*` | `/etc/orbit/agent.env` on the VPS (0600) | see `deploy/agent.env.example` |

Steps 1 to 6 change nothing on the live site. Step 7 is the cutover.

## 1. Create the database

```sh
npx wrangler d1 create orbit          # note database_id
export ORBIT_D1_ID=<database_id> && node scripts/config.mjs
```

`config.mjs` writes the ignored `wrangler.deploy.jsonc`, which the admin CLI also uses.

## 2. Worker secrets

For every "Worker secret" row above: `npx wrangler secret put NAME --name orbit`
(accept creating the Worker the first time). They survive later deploys.

Do not save a secret in the Cloudflare dashboard while a deploy runs, or from a page opened before the last one: on
2026-12-25 such a save put older code live again. Orbit then shows a banner with both commits, unless the code that came
back is older than the banner. Run the deploy workflow again.

## 3. Access for the agent (Zero Trust dashboard)

1. Access controls > Service credentials > Service Tokens: create `orbit-agent`. Copy the client id
   and secret straight into `agent.env` on the VPS. Note its expiry (add it to Renewal).
2. Applications > Add > Self-hosted, domain `orbit.example.com`, **path `api/agent`**. One policy,
   action **Service Auth**, include that service token. Note the AUD: it is `ORBIT_ACCESS_AGENT_AUD`.

The existing application for the whole hostname stays as it is (Allow, your email only).
The more specific path wins, so the service token opens nothing else.

## 4. First deploy

Add the GitHub secrets and the `ORBIT_D1_ID` variable, merge to `main` (or run the `deploy` workflow).
It applies D1 migrations and deploys. The Worker has no route and no `workers.dev` URL, so it is not
reachable yet.

## 5. Move the data

Do this before anything else writes to the new audit log (that includes the admin CLI), and do not
change things in the old app afterwards.

```sh
# on the VPS
sudo python3 export_d1.py /var/lib/orbit/orbit.db /root/orbit-export.sql
# copy it to your machine, then
npx wrangler d1 execute orbit --remote --config wrangler.deploy.jsonc --file orbit-export.sql
node scripts/admin.mjs verify
rm orbit-export.sql            # and the copy on the VPS
```

Carried over: **passkeys** (no need to register again), renewals, module switches, map places,
attention, history, audit log. Not carried over: sessions and the PIN, so sign in with your passkey
and set the PIN again.

If there is no passkey yet, or the import is skipped: `node scripts/admin.mjs bootstrap` prints a one-time
code (10 minutes). There is no public endpoint that creates codes.

## 6. Agent token

```sh
node scripts/admin.mjs agent-token vps     # shown once; put it in agent.env
```

Revoke it at any time in Settings > Sources. Turning the Devices module off also rejects the agent.

### Services and timers (for the Apps page)

A token made before this feature may only send devices. To add the VPS view of your apps:

1. On your computer, in `worker/`: `node scripts/admin.mjs agent-scopes vps devices,services` (use the label shown in
   Settings > Sources). The token itself does not change.
2. Install the new agent from the release workflow, as in step 7.
3. In `/etc/orbit/agent.env` list what to report, then `sudo systemctl restart orbit-agent`:

```sh
ORBIT_UNITS=vps-9router,vps-idx-gateway,vps-social-vault,vps-switchyard-studio,vps-job-agent,vps-tailmon,vps-node-agent,caddy,syncthing,nouride
ORBIT_TIMERS=vps-backup,vps-verify-backup,vps-idx-collect,vps-idx-eod,vps-idx-alerts,vps-job-agent-run,vps-watchdog
```

Check it with `journalctl -u orbit-agent -n 20`: `push services: status 403` means the scope from step 1 is missing.
Without these steps the public checks still work; Orbit then cannot tell a stopped app from a broken route.

### App graphs (optional)

Memory and restarts are graphed with any agent that reports the services above. CPU, processes and the whole-VPS
numbers need the newer agent binary (`deploy/install-agent.sh`, as when it was first installed). Network and disk
traffic are counted by systemd only where accounting is on. For each service whose traffic you want:

```sh
sudo systemctl set-property vps-9router.service IPAccounting=yes IOAccounting=yes
```

For Worker apps, edit the app under Apps and choose its Worker. Requests, errors, CPU time and hostname traffic use
`ORBIT_CF_ANALYTICS_TOKEN` (see Usage below). Hostname traffic also needs **Zone > Analytics: Read** on that token;
without it the panel says so and shows the rest.

### Usage (optional)

The Usage page shows how much of the free limits is used. Make a Cloudflare API token with **Account > Account
Analytics > Read** and nothing else, then:

```
cd worker
npx wrangler secret put ORBIT_CF_ANALYTICS_TOKEN
npx wrangler secret put ORBIT_CF_ACCOUNT_ID    # if it is not set yet
```

The first numbers arrive within 15 minutes; Cloudflare keeps 31 days and Orbit keeps a year. A part that Cloudflare
refuses is named on the page, the rest still shows. For GitHub Actions minutes, add the **Plan: Read** account
permission to the fine-grained token in `ORBIT_GITHUB_TOKEN`. The number shows on the GitHub page. GitHub's
REST reference lists this permission for the billing report, while its billing tutorial says fine-grained tokens are
not supported; if it still answers 403 with the permission set, the minutes are not available to this token. Alerts go out at 70% and 90% of a limit.

### AI usage from 9Router (optional, for the Costs page)

The agent reads the daily totals and per-model totals that 9Router stored on the same machine. It
calls `/api/usage/chart` and `/api/usage/stats` on a loopback address and nothing else, so no AI
provider is contacted. Keys, account names and requests are dropped before anything is sent. Use
9Router 0.5.8 or newer; older versions have public security advisories.

1. On your computer, in `worker/`: `node scripts/admin.mjs agent-scopes vps devices,services,ai`.
2. On the VPS, as the user that runs 9Router, write its CLI token into the agent's settings without
   printing it. `DATA` is 9Router's data directory (`DATA_DIR`, or `~/.9router`):

```sh
DATA=~/.9router
{ echo ORBIT_9ROUTER_URL=http://127.0.0.1:20128
  printf 'ORBIT_9ROUTER_TOKEN=%s\n' "$(printf '%s9r-cli-auth%s' "$(cat $DATA/machine-id)" "$(cat $DATA/auth/cli-secret)" | sha256sum | cut -c1-16)"
} | sudo tee -a /etc/orbit/agent.env >/dev/null
```

3. Install the new agent from the release workflow, then `sudo systemctl restart orbit-agent`.

That token also opens 9Router's shutdown and database export, which is why it stays in
`agent.env` (mode 0600) and why the agent refuses any address that is not on the same machine. If
9Router runs in Docker, its data directory is inside the container's volume and its port must be
published on `127.0.0.1`. `ai` answering `403` in the agent's log means the scope from step 1 is
missing. The token changes if the machine id or `auth/cli-secret` changes.

The subscription totals on the same page come from the amounts in Renewal, such as `USD 20` or
`Rp 150.000`. An amount without a currency is listed as unreadable rather than guessed.

### Coding assistants on your computer (optional, for the Costs page)

`orbit-link` on a Mac or PC counts what your assistants used in the last 90 days and sends day, assistant, model, tokens and
estimated cost. No prompt, reply, path or project name is sent, no assistant's sign-in is read and no AI provider is asked,
apart from DeepSeek's balance route when you save its key.

| Assistant | Where the numbers come from |
| --- | --- |
| Claude Code, Codex, Antigravity, OpenCode, Muse, Copilot, Grok, Cursor, Pi | `t3 usage cost`, from your running T3 Code server. Only those with "Show in Usage" on in T3 Code |
| Command Code | `~/.commandcode/projects` |
| DeepSeek Harness (DSH) | `~/.dsh/sessions`, or `$DSH_HOME`. It stores no price |
| DeepSeek balance | `GET https://api.deepseek.com/user/balance` |

1. Install the new `orbit-link` as below ([on a Mac or a Windows PC](#on-a-mac-or-a-windows-pc)).
2. Give your computer's token the `ai` scope. In `worker/`: `node scripts/admin.mjs agent-scopes mac vault,skills,skills-send,ai`,
   with your token's label and the scopes you want it to keep. Without a token yet:
   `node scripts/admin.mjs agent-token mac ai`, then `orbit-link set ORBIT_COMPUTER_TOKEN`.
3. Optional: `orbit-link set DEEPSEEK_API_KEY` for the balance.
4. `orbit-link usage` shows what would be sent, and sends nothing.
5. `orbit-link usage on`, then restart `orbit-link` if it was running before the update (`orbit-link install`). It sends every
   30 minutes. If `t3` is not on your PATH, name the command: `orbit-link usage on --t3 npx -y t3@0.1.18`.

Orbit shows these totals beside the 9Router ones and never adds them: the same request can be in both. `orbit-link usage off`
stops sending.

### Connection chart and hardware

A new `orbit-agent` pings every device with `tailscale ping` every 5 seconds and sends the results with its minute
push. Install it the same way as before; no new setting. `ORBIT_PING=0` in `/etc/orbit/agent.env` turns it off. The
chart says how the VPS reaches a device. While a chart of the last hour is open, the agent sends every 10 seconds.

A computer shows its hardware when it runs a new `orbit-link` whose host name is the same as its Tailscale name.

### Telegram alerts

You can use the bot that already sends the VPS watchdog's messages, or make a new one with @BotFather and send it
`/start` once. The token and chat id of the existing bot are in `/etc/vps-env/alerts.env` on the VPS. In `worker/`:

```sh
npx wrangler secret put ORBIT_TELEGRAM_TOKEN --name orbit
npx wrangler secret put ORBIT_TELEGRAM_CHAT --name orbit    # the numeric chat id
```

Then Settings > Telegram > Send a test. Anything that is broken at that moment is reported by the next run. Settings >
What to send decides which modules send. Messages contain app and device names, and titles of cards, threads and reminders
if you switch those modules on, so use a private chat.

Devices send alerts too: a device in `ORBIT_IMPORTANT_NODES` that drops or comes back, a disk at 90%, a Tailscale
key that expires soon, and a silent agent.

Orbit can not report its own outage. The agent package therefore installs `orbit-watch.timer`, which uses the VPS's own
`vps-notify.sh` when Orbit has not accepted data for 15 minutes. Check it with `systemctl list-timers orbit-watch.timer`.

### MCP servers

```sh
openssl rand -hex 32 | npx wrangler secret put ORBIT_VAULT_KEY --name orbit
```

Nobody needs to know this key. If it is lost or replaced, enter each server's token again; nothing else is affected.

Then MCP hub > Add app > Use an MCP address. For Switchyard Studio, create a token on the VPS with
`switchyard-studio token create --name orbit --scope read --db <its database>`, and enter it with the address
`https://<studio host>/mcp`. Every tool starts as "ask".

### Sign in to apps

MCP hub > Add app. Most apps need nothing here: Orbit registers itself and you approve in the browser. Three cases differ.
Never sign in with an office account.

**Google (Gmail, Drive, Calendar, Docs, Sheets, Slides, Tasks).** Google wants a client of your own, once for all of them
([Google's guide](https://developers.google.com/workspace/guides/configure-mcp-servers)):

1. Google Cloud console: make a project. Enable the API of each product and its MCP service, for example
   `gcloud services enable gmail.googleapis.com gmailmcp.googleapis.com`.
2. Google Auth Platform: audience External, and add yourself as a test user.
3. Clients > Create: type **Web application**, tick **Use this client for an AI-powered agent**, redirect address
   `https://orbit.example.com/tools/callback`.
4. Enter the client ID and secret in Orbit when it asks. They are stored encrypted.

While the Google app is in "Testing", Google ends each sign-in after 7 days and Orbit asks you to sign in again. Orbit only
requests reading scopes, so Google itself refuses to send, change or delete.

**GitHub.** Make a fine-grained token with read permissions. Orbit uses GitHub's read-only MCP address.

**Vercel.** It looks up who Orbit is at `https://orbit.example.com/oauth/client.json`. In Zero Trust, add a self-hosted application for
exactly that path with a **Bypass / Everyone** policy, then set `ORBIT_OAUTH_DOCUMENT` to `1` with `npx wrangler secret put`.
The address shows Orbit's name and redirect address, nothing else, and is off until you set this.

**An API without MCP** (Add app > Add an API). Choose "Browser sign-in". Orbit reads the sign-in address, the token address and the
scopes from the OpenAPI file, or you enter them from the service's documentation. Make an OAuth client there with
`https://orbit.example.com/tools/callback` as redirect address. Google only renews a sign-in if the sign-in address ends in
`?access_type=offline&prompt=consent`. Check that the token address belongs to the service, because your client secret goes there.

### Agents

An agent needs two things: a Cloudflare Access service token, which opens `/mcp` and nothing else, and its own Orbit token.

1. Zero Trust > Access controls > Service credentials > Service Tokens: create one per computer, for example `claude-mac`.
   Add its expiry to Renewal.
2. Applications > Add > Self-hosted, domain `orbit.example.com`, **path `mcp`**. One policy, action **Service Auth**,
   include that service token. Do not reuse the `api/agent` application.
3. `npx wrangler secret put ORBIT_ACCESS_MCP_AUD --name orbit` with the AUD of this application.
4. MCP hub > Agents > New connection. Pick the assistant and turn on the apps it needs. **Connect** shows the steps and the
   settings to paste for that assistant, and the Orbit token once.

Keep the three values in the keychain of the computer where the agent runs. On a Mac:

```sh
security add-generic-password -a orbit -s ORBIT_MCP_TOKEN -w          # asks for the value; repeat for the other two
# in ~/.zshrc
for v in ORBIT_MCP_TOKEN ORBIT_MCP_ACCESS_ID ORBIT_MCP_ACCESS_SECRET; do
  export $v="$(security find-generic-password -a orbit -s $v -w 2>/dev/null)"
done
```

`claude mcp list` must then say `orbit … Connected`. Tools set to "allow" run at once. For "ask", the agent gets an approval
id; you approve or refuse on the MCP hub page within 15 minutes (Settings > Agents > Approvals changes that), and the agent then runs it once with `resume`. With
alerts on, Telegram says when something waits. Approvals need `ORBIT_VAULT_KEY`, because the input is stored encrypted. To stop an agent, switch it off or remove it on the same page; the next call already fails. To stop
all agents at once, use Settings > Security > Emergency.

### Connect an app without a token

For an app on a computer that already runs Orbit Link (design: [ezlink.md](ezlink.md)). It needs `orbit-link` version 7
there: put the new program in place and run `orbit-link install` again.

1. MCP hub > Agents > **Connect app**: the computer, the app (Herdr or Terminal), **Connect**. It asks for your passkey.
2. Orbit asks that computer to make one real call. "Works" means it did. An offline computer is tested when it returns.
3. The app runs `orbit-link call --app herdr orbit/kanban_boards`. `tools`, `describe` and `resume` take `--app` too.

There is nothing to save or paste, and it works over SSH, because the running `orbit-link` sends the request. **Test**
repeats the call. Removing the connection stops it at once, and so does removing the computer. Every program of your user
on that computer can use the name of any app connected there, so keep the tools of each app few. With `--app` the values
of the `terminal` connection below are never used.

### The hub from a terminal

`orbit-link` is an agent too, so the same rules, approvals and log apply. Make a connection named `terminal` in MCP hub > Agents and
keep its address and three values with `orbit-link set`: `ORBIT_MCP_URL` (`https://<orbit>/mcp/terminal`), `ORBIT_MCP_TOKEN`,
`ORBIT_MCP_ACCESS_ID` and `ORBIT_MCP_ACCESS_SECRET`. On a server set them as variables. Then:

```sh
orbit-link tools boards
orbit-link call studio/list_boards '{"limit": 5}' | jq
```

A call that needs your approval prints a link and ends with code 3. `orbit-link resume <id>` runs it after your yes.

### Agents that sign in through the browser

An agent that supports OAuth can go without a token. In Cloudflare Zero Trust open the Access application for `/mcp`:

1. Add an **Allow** policy for your own login, next to the Service Auth policy.
2. Advanced settings > **Managed OAuth**: on. Allow localhost and loopback clients, which command line agents use.
3. In Orbit: MCP hub > Agents > Connect > Token > **Browser sign-in**. The agent's token stops working, and only the person who pressed this
   can sign in for it.
4. `claude mcp add --transport http --scope user orbit https://<orbit>/mcp/<agent>`, then `/mcp` in Claude Code to sign in.

claude.ai as a custom connector: people report that its sign-in fails with Managed OAuth
(github.com/anthropics/claude-ai-mcp/issues/410). Orbit's side is ready, so try it again when that is fixed; its redirect
address then goes in the list of allowed ones. None of this was tested on a real Cloudflare account yet.

### Orbit Link: servers without a public address

`orbit-link` runs on a computer, connects out to Orbit and shares the MCP servers listed in a file on that computer. Orbit
can only name a server from that file. It cannot send a command or see more tools than the file shares. It can change the file
only after you allow that on the computer, see [Edit link.json from Orbit](#edit-linkjson-from-orbit-optional).

On the VPS, from the unpacked release:

1. `sudo ./install-link.sh ./orbit-link`. It creates the user `orbit-link` and prints this computer's **public key**.
2. In `/etc/orbit/link.env` set `ORBIT_URL`, the same Access service token as in `agent.env`, and the tokens of the servers.
3. In `/etc/orbit/link.json` list what to share. The example has Notes and Social Vault with their reading tools only.
   - Notes: add an `[[agents]]` entry `orbit` to `/etc/braind/braind.toml` with its own token, no `write_prefixes`,
     `can_propose = false`, and only the `read_prefixes` you want agents to read. Leave out folders with work or private
     notes. Then `sudo usermod -aG brain orbit-link`, so that it may open the socket.
   - Social Vault: put the `social-vault-mcp` binary in `/usr/local/bin`. Its key can also write, so keep the writing tools
     out of `tools`; then this computer refuses them, whatever Orbit says.
4. Try it here first. This talks to the servers only and shows what would be shared:

```sh
sudo systemd-run -q --pipe --wait -p User=orbit-link -p EnvironmentFile=/etc/orbit/link.env /usr/local/bin/orbit-link check
```

5. MCP hub > Add a computer: a name and the public key. This asks for your passkey.
6. `sudo systemctl enable --now orbit-link`. The page must say "Connected"; if not, see `journalctl -u orbit-link -n 20`.
7. Choose **Use** next to a server, then set the rules of its tools as usual, and tick the server for your agents.

`orbit-link` (version 3) uses a changed `link.json` by itself within seconds, or once its runs, calls and power actions have
ended. It closes open terminals then. A file with a mistake is not used; the log says why. When a server is run or reached differently, Orbit
blocks it until you choose **Accept change**. `npx` and similar need an exact version. To stop everything: `sudo systemctl
stop orbit-link` on the computer, or **Switch off** in Orbit. Do not install it on an office computer.

#### On a Mac or a Windows PC

Only on your own computer, never on one from the office. The program runs as you, without administrator rights.

1. Download `orbit-link-darwin-arm64` (Apple silicon), `orbit-link-darwin-amd64` (Intel) or `orbit-link-windows-amd64.exe` from
   the release and compare it with `SHA256SUMS`. Keep it in a fixed place, for example `~/bin/orbit-link` or
   `%LOCALAPPDATA%\orbit-link\orbit-link.exe`. On a Mac: `chmod +x`, and `xattr -d com.apple.quarantine <file>` when a browser
   downloaded it. The program is not signed by Apple or Microsoft.
2. `orbit-link setup` asks for the address of Orbit and the Access service token, and prints the **public key**. The values
   go into the Mac's Keychain, or into a file that only your Windows user can decrypt.
3. `orbit-link import` lists the MCP servers of Claude Code, Claude Desktop, Antigravity, Gemini CLI, Cursor, VS Code and Codex.
   For another agent, name its settings file. It shows names and addresses, never keys or commands. Add
   the ones with an address in Orbit. `orbit-link import --write` adds the ones that run on this computer to `link.json`, and copies their keys
   to the store of step 2.
4. In `link.json` limit `tools` to what Orbit may see, then `orbit-link check`. Give a server another key with
   `orbit-link set NAME`.
5. MCP hub > Computers > Add a computer, with the public key.
6. `orbit-link install` starts it now and at every login. `orbit-link uninstall` ends that. Run `install` again after a change in
   your `PATH` or in a saved secret.

While the computer sleeps, its servers show as offline and calls to them fail at once.

The app for the status bar is described in [DESKTOP.md](DESKTOP.md). It can do these steps for you, and needs version 5.

#### T3 Code

Orbit shows the threads of [T3 Code](https://t3.codes) on your computer, and starts, messages and stops them. It uses T3 Code's own
MCP server through Orbit Link, so T3 Code needs no public address. Do the steps of the section above first.

1. Find the address: `t3 mcp url` prints it in newer versions. Otherwise it is `origin` in `~/.t3/userdata/server-runtime.json` plus
   `/mcp`. If the port changes when T3 Code restarts, start it with a fixed one (`--port`).
2. Add it to `link.json`. The list of `tools` matters: T3 Code has more than 80, and Orbit needs only these.

   ```json
   {
     "name": "t3code",
     "url": "http://127.0.0.1:3773/mcp",
     "bearer": "T3_TOKEN",
     "tools": ["t3_project_list", "t3_thread_list", "t3_thread_read", "orchestrator_capabilities", "t3_thread_launch", "t3_thread_send", "t3_thread_interrupt"]
   }
   ```

   To let Orbit only look, leave out the last three.
3. `orbit-link sign-in t3code` opens T3 Code's page in your browser. It asks for a pairing code, which T3 Code shows in its settings,
   and for how much Orbit may do. **Read only** is preselected. Choose **Supervised** or more to start and message threads. T3 Code
   refuses a thread that is freer than what you chose here. The token goes into the Keychain (on Windows, the encrypted file).
4. `orbit-link install`, then MCP hub > Computers > accept the server and **Use it**.
5. T3 Code page > **Projects**: choose the ones Orbit may see. At most 8.

What to know:

- The sign-in ends after 30 days, and T3 Code has no way to extend it. Run step 3 and `orbit-link install` again. You can revoke it
  earlier in T3 Code.
- Only chosen projects are read or stored. Projects with `fast-8` in their title, folder or Git address can not be chosen. Another
  office project looks like any other to Orbit, so do not choose it.
- Orbit stores titles, status, model and links of open threads. Messages are read when you open a thread and are not stored.
- Starting and messaging need a recent passkey login. Every start, message and stop is in the audit log, without the text.
- **Full access** can not be asked for from Orbit. Permissions a thread waits for can only be given in T3 Code.
- An agent of the hub that you give these tools does not go through the T3 Code page. It could ask for threads of **every** project,
  office ones included. Leave them unticked for agents unless that is fine.

#### Search the clipboard (optional)

Orbit can search what GlazeClip kept on a computer: Devices > Clipboard in the web app, and the page Clipboard in Orbit
Desktop. It needs `orbit-link` 8 and is off until that computer's `link.json` says so:

```json
"clipboard": { "exclude": ["Messages"] }
```

- `exclude` leaves out clips copied from these apps. Password managers are always left out, as is anything that looks like a
  password, key, one-time code or card number. That filter guesses, so do not treat it as a vault.
- The history is read only. GlazeClip's `vault.db` is never opened.
- Nothing is stored in Orbit. The question and the answer pass through the Worker, and the audit log keeps only that a search
  was made. A search from the web asks for your passkey. Agents have no access.
- `database` names the `history.db` when it is not in the usual place.
- Pinning a clip and putting it back on that computer's clipboard need GlazeClip 0.4.13 with
  **Settings > Privacy & Vault > Let other apps pin and copy clips** switched on. Nothing is typed or pasted for you.
- **Save as note** writes the text to `Clips/` inside the folder chosen under Context & Memory. It refuses text that looks
  like a secret or office work.

#### Edit link.json from Orbit (optional)

Off until you allow it on each computer. Needs `orbit-link` version 3 there.

1. Work > Harness > **Edit link.json** shows a command with the public half of your passkeys. Run it on that computer:
   `orbit-link manage CODE` (on a Linux server with `sudo`). Only do this with
   a code you just copied from your own Orbit.
2. Open `link.json` in Orbit with a passkey or your PIN, change it with the forms or as JSON, and choose **Review changes**. The
   computer checks the text and lists what would change.
3. **Sign with passkey and save.** A PIN is not enough here, because the computer cannot check one.

How far a signature goes is decided by the command, not by Orbit:

| | takes access away | gives Orbit more access |
| --- | --- | --- |
| `orbit-link manage CODE` | applies at once | waits for `orbit-link approve` on the computer |
| `orbit-link manage CODE --direct` | applies at once | applies at once |

What protects it:

- The passkey signs the exact new text, the version it replaces, this computer and a number that works once for five minutes.
  `orbit-link` checks that against the passkeys saved there. A stolen session, a guessed PIN or a copy of the database is not enough.
- It does **not** protect against an Orbit that was taken over and shows you something else than you sign; your next
  sign-in could be misused the same way. That is what the wait for `orbit-link approve` is for: it prints the new entries on
  the computer. Use `--direct` only where you accept that.
- The rules for `link.json` still hold: no office machines, exact versions, no vaults.
- Orbit does not store or log the file. The log says who opened and signed, with the start of the file's hash.
- Secrets are not in the file, only their names. Set values on the computer with `orbit-link set NAME`.

`orbit-link undo` puts the previous version back; the last 10 are kept in `link.json.old` and can be loaded in Orbit.
`orbit-link manage off` ends it. After you add or remove a passkey, run the command again.

On a Linux server the service cannot write in `/etc`. The command copies the file to `/var/lib/orbit-link/link.json`, which is
used from then on, and saves the passkeys in `/etc/orbit/owner.json`, which the service cannot change. Run `approve` and `undo`
there as the user of the service: `sudo -u orbit-link orbit-link approve`. If you set `ORBIT_LINK_CONFIG` yourself, that file stays
in use; run `manage` with the same variables and let the service's user write in that folder.

#### Runs: a coding harness works on a kanban card

A computer can also let Orbit start Claude Code (`claude`), Command Code (`cmd`) or DeepSeek Harness (`dsh`) in folders that
you list. This is off until `link.json` has a `runs` part, and needs a new `orbit-link` (version 2) with the harness signed
in for the same user. Only on your own computers.

```json
{
  "servers": [],
  "runs": {
    "parallel": 2,
    "minutes": 60,
    "workspaces": [
      { "id": "orbit", "path": "/Users/you/code/orbit", "harness": ["claude", "dsh"], "permission": "accept-edits" }
    ]
  }
}
```

A workspace can also say, each off by default:

| Setting | What it allows |
| --- | --- |
| `"setup": ["yarn install --frozen-lockfile"]` | Up to 5 commands run once in the new worktree of a card, before the harness, without a shell. One that fails ends the run. |
| `"checks": ["go test ./..."]` | Up to 5 commands run after the harness, without a shell. Their result shows on the card. |
| `"push": true` | An approved card branch may be pushed to `origin`, never the default branch, never with force. |
| `"merge": true` | An approved card branch may be merged into what the folder has checked out, or applied to its files. |
| `"office": "local"` | A folder of office code. See below. |
| `"ask": true` | Claude Code (with `default` or `accept-edits`) asks in Orbit before what it would be refused. A yes needs your passkey; no answer in 10 minutes is a no. |

| `permission` | `claude` | `cmd` | `dsh` |
| --- | --- | --- | --- |
| `default` | refuses what needs a yes | refuses what needs a yes | read-only |
| `plan` | plan only | plan only | read-only |
| `accept-edits` | edits files | refuses edits and commands | writes and runs commands, kept inside the folder |
| `full` | everything, commands included | everything (`--yolo`) | `danger-full-access` |

Command Code in a run can change files or run commands only with `full`: without `--yolo` its headless mode blocks both,
also under `accept-edits` (read in the code of `command-code` 1.100.3, not tried signed in). Use `claude` or `dsh` for a
folder that should allow edits and nothing more.

Instead of typing paths, open **Harness > Edit link.json** (after `orbit-link manage` on that computer) and use **Find
folders**: the computer lists the Git checkouts under a folder inside your home folder, three levels deep, and leaves out
office code by name and Git remote. Tick the ones to offer. Each starts with `claude` and `accept-edits`, and nothing changes
until you review and sign. An office clone with no telling name or remote can not be detected, so read the list.

**Antigravity** (`agy`) is a harness too: `default` refuses what needs a yes, `plan` only plans, `accept-edits` edits files and
`full` passes `--dangerously-skip-permissions`. orbit-link tells Orbit which harnesses it has, with their models and effort
levels (`agy models`, `cmd --list-models`; Claude Code has no such command, so its short model names are listed and another
name can be typed). Under **Harness** you can switch a harness off or limit its runs, minutes, turns, dollars, models and quiet
hours; these only narrow what `link.json` allows. **Workspaces** lists every folder with its defaults.

These need orbit-link version 4: run the release workflow and update each computer.

`orbit-link check` shows the folders and whether each harness was found. On a card that moves **in steps**, open **Runs**, choose the computer and folder and press **Start run** (needs
your passkey). With the same folder id on several computers, **Any computer** takes the one with the least to do.

A card can keep its computer, folder, harness and model. Moving such a card to **To do** (from Backlog, Review or Failed), saving a new one there, or sending its work back
starts the run, with your passkey. A computer that is away gets the run when it connects, within a day. A run that failed (the harness reported an error, gave no result, was cut off
or never arrived) is tried twice more with the same words, then the card goes to Failed. Stops, time-outs and sign-in problems are not retried, and neither are runs that an agent started.

What happens to your code:

- In a git folder each card gets its own worktree next to the key of `orbit-link`, and each run a branch
  `orbit/<card id>/<run id>` in it. Your checkout is not touched. A new worktree has only what git tracks: `node_modules`, `.env` and the like are not there.
- The card shows the output and the diff. **Keep and finish** commits on that branch with your git identity and removes the
  worktree. You can leave out files or single hunks, edit the commit message and, with `push`, push the branch or open a
  pull request (with your `gh`, when it is signed in). Nothing is merged unless you press **Merge** or **Apply** on a
  folder with `"merge": true`: a merge is tried and checked apart first (the checks have about 3 minutes), and neither
  writes over uncommitted work. Lines you note go back with **Send back**, which keeps the worktree for the next run, **Throw away** deletes the branch.
- What each run left is also kept under `refs/orbit/run/`, and what you left out under `refs/orbit/left/`.
- A worktree not used for 7 days is removed when the next run starts, and made again, changes included, when the card
  is used. Ignored files such as `node_modules` do not come back; `setup` runs again.
- Deleting a card leaves its worktree and branches on the computer.
- A folder without git is changed directly, and runs there wait for each other.
- When a harness needs a decision it ends with a question, and the card waits in **Waiting for input** for your answer.
- Files added to a card (5 files, 1 MB together) are put in `.orbit-attachments/` for the time of a run and never committed.

Safety:

- Orbit sends the folder's id, the harness, the task, the card's files and a session id. It can not send a command, a path or
  an option, and can not raise a folder's permission. Only your own comments go along with the task.
- A harness also loads what the folder itself brings (`CLAUDE.md`, settings, hooks, MCP servers, mods). List only folders
  you trust. `cmd` is started with `--trust` for that reason.
- Orbit's own variables and the secrets of shared servers are not passed on to the harness.
- Output is kept on the computer until Orbit confirms it, so a lost connection loses nothing. A restart of `orbit-link` ends
  its runs; they show as cut off.
- A folder with `fast-8` in its path or Git remote is refused, unless it says `"office": "local"`. Another office clone looks
  like any folder, so do not list one without it.
- Agents of the MCP hub can start a run only with your approval for every call, and can not keep or answer one.

**Office folders.** With `"office": "local"` Orbit is told only the card's state, the branch and file names, names of tools,
how many lines changed and whether each check passed. What the harness says, the lines it changed, the commands it ran and
`AGENTS.md` stay on the computer: the whole output is in `local/<folder>/<card>.log` next to the key of `orbit-link`, and
**Open on the computer** on the card shows the worktree, the diff and that log in the first editor it finds (Zed, VS Code,
Cursor, Windsurf, Sublime Text).

**Show the changes from this computer** reads the diff and the log into the card page, when the browser is on the computer
that ran the card. `orbit-link` then serves them on a port of `127.0.0.1` to Orbit's address only, with a ticket that lasts
five minutes; Orbit carries the port and the ticket and none of the code. Chrome asks once to let the page reach this
device. Safari does not allow it. Files and hunks can be left out there when you keep; notes on lines can not, because a note would
send the line to Orbit. What you write on the card, and branch and
file names, still go to Orbit. Only use it where your company allows coding agents on the code. `ask` does not go with it. With `"push": true`,
Push and Keep-and-push send the card's branch to the folder's own `origin`; no link to it goes to Orbit.

**Branches.** A card can start from any branch of its folder. **Fetch from origin** asks the remote for new ones. The card
still works on branches of its own, made from the one you picked.

**AGENTS.md.** Under **Workspaces** you can edit the folder's `AGENTS.md` (not for an office folder), also through the
`kanban_agents_read` and `kanban_agents_write` tools, which always ask. It is saved into the folder, not committed, and each
run there gets it, Claude Code too.

**Progress and stuck runs.** `claude`, `agy` and `dsh` get a tool server for the run with a `progress` tool, so the card
shows their plan. A run that says nothing for `idle` minutes (15 by default, set in `runs`) is stopped as stuck and tried
again like a failed one; halfway there the card says it has gone quiet. Command Code only speaks at its end, so this does not
apply to it. **Throw away changes** on a card removes the worktree and branch of a run that went wrong.

Where it works: made for a Mac or a Windows PC. The hardened systemd unit of a server can not write to your folders, so on
the VPS run `orbit-link` as your own user instead if you want runs there. On Windows, Command Code is looked for as `cmdc`,
never as `cmd`, which is the system's shell.

### Herdr: see your own Claude Code sessions (optional)

[Herdr](https://herdr.dev) runs terminals in its own program, `herdr-core` (`hc`). For a folder marked
`"herdr": true` under `runs.workspaces`, orbit-link tells Orbit about the Claude Code sessions you run there
yourself, also in its git worktrees: the folder, branch, state (working, needs you, finished a turn) and the names and
line counts of files changed since the session was first seen. Work that was already uncommitted then is left
out until the file changes again; its line counts are against the commit of that moment, so they include the older
edits. Restarting orbit-link starts the count again. They show under **Runs**.

It only listens. It starts no terminal, types nothing and sends no screen text, title or command. A folder with
`"office": "local"` can not be marked. File names include changes you make by hand while the session is open. The list lives in the computer's
Durable Object, not in D1. Needs Claude Code 2.1.295 or later (interactive, not `claude -p`) and a macOS or Linux
computer. If `hc` uses its own socket path, set `HC_SOCKET` for orbit-link.

To use it: update `orbit-link` on the computer, tick the folder in **Devices**, `link.json` (or add `"herdr": true`),
and confirm the change.

### Disk, memory, processor and graphics

A computer running `orbit-link` tells Orbit every minute how busy and full it is, on Linux, macOS and Windows. Nothing
to set; `"metrics": false` in `link.json` turns it off. Orbit matches it to the device by host name, or by the name you
gave the computer in Orbit, so use the Tailscale name there. Tailmon is no longer needed for this.

A Linux server without `orbit-link` can be looked at over ssh by the one on the VPS. It runs one fixed read-only command,
with the same strict host keys as the terminal, so `orbit-link` must run as a user that can ssh there:

```json
"probes": [{ "device": "tokyo", "ssh": "orbit@tokyo" }, { "device": "germany", "ssh": "orbit@germany" }]
```

### Power: turn a PC on and off (optional)

Add a `power` part to `link.json` on the VPS. Each command is a program with its arguments, with its full path, run
without a shell. The Tuya key stays where your script reads it, such as `~/bin/tuya.conf`. Orbit never sees a command
or a key; it sends the name of the target and of the action.

```json
"power": [{
  "id": "pc",
  "device": "windows",
  "on": ["/home/you/switchyard/scripts/power/pc-on"],
  "shutdown": ["/home/you/switchyard/scripts/power/win-off"],
  "cut": ["/home/you/switchyard/scripts/power/plug-force", "off"],
  "live": ["/home/you/switchyard/scripts/power/plug", "live"],
  "energy": ["/home/you/switchyard/scripts/power/plug", "energy", "7"],
  "tariff": 1444.70
}]
```

`device` is the name in Tailscale. The scripts use your SSH keys, so run `orbit-link` on the VPS as your own user, as
for runs. `orbit-link check` lists the targets. The buttons appear on Devices and
ask for your passkey; cutting the outlet also asks you to type the name. Switching the Devices module or the computer
off removes them. `tariff` is rupiah per kWh and only multiplies what the plug reports.

### Terminal: a shell on a server from Orbit (optional)

**This is the most powerful thing Orbit can do. Leave it off unless you want it.** A `terminals` part in `link.json`
lets you type in Orbit and have the VPS run `ssh` to a host you named:

```json
"terminals": [{ "id": "tokyo", "device": "tokyo", "ssh": "orbit@tokyo" }]
```

- `ssh` is a host from `~/.ssh/config` or `user@host`. Orbit never sends a host or a command, only the id and your
  keys. Make a user for this on each server instead of using root, and connect once by hand so that its host key is
  known: unknown keys are refused, and so are password prompts.
- Run `orbit-link` on the VPS as your own user (or a user with that key). Not on Windows.
- Each session asks for your passkey or PIN, however recently you signed in. Locking or signing out ends it at the next
  key you press. At most two at once, closed after 15 minutes without typing, and by **Close all
  sessions**, the Devices switch or the computer's switch. Orbit logs who, where and how long, never what was typed.
- No agent can use it: it is not an MCP tool and agent tokens can not open it.
- The text passes through your Cloudflare account. It is not stored there.
- Do not list an office machine.

### Skills on your own computer (optional)

Agents read your skills through Orbit already. `orbit-link skills` also puts them into the folders of Claude Code
(`~/.claude/skills`), Antigravity (`~/.gemini/config/skills`) and Codex (`~/.agents/skills`), for agents that work without
Orbit. Name a folder for another agent. It uses the token of step 3 below. It first shows the changes, and `--write` makes them.
Your own skills and files that you edited there stay as they are. A skill that would run a command while an agent loads it
(`` !`command` `` in Claude Code) is refused, so that access to Orbit never becomes a shell on your computer.

A skill brings its other files along. They are written as plain files, never as programs that start by themselves.

**The other way: skills from your computer into Orbit.** The token needs the scope `skills-send`. In `worker/`, with the scopes it
has now plus this one: `node scripts/admin.mjs agent-scopes mac vault,skills,skills-send`. Then:

```sh
orbit-link skills send                                  # list the skills here and where they come from
orbit-link skills send --from OWNER/REPO                # show the files of all skills that npx skills got from there
orbit-link skills send --from OWNER/REPO --write        # send them
```

You can also name skills, or use `--npx` for everything that `npx skills` got from GitHub. Each skill waits on MCP hub > Skills until
you approve it. Nothing reaches an agent before that. The list marks skills that have scripts or a command that runs on load. You can
pick several and approve them together, but a skill without scripts can still tell an agent to do something harmful.

Of the header only name and description are kept. A skill with what looks like a key, or with an office name in it, is not sent at all.
Files that are hidden or not text stay on the computer, and the review page names them. Do not send skills of your employer.

Files over 100 KB, and skills with more than 60 files or 400 KB of text, need `--force`. The limits of Orbit are 2,000 files, 1.5 MB
for one file and 16 MB for a skill. Such a skill is often a whole repository, and the page then opens the files only when you click.

**New versions.** This compares the skills that Orbit has with the ones on this computer:

```sh
orbit-link skills update             # compare only
orbit-link skills update --write     # run `npx skills update -g`, then send what changed
```

Only files that Orbit does not have yet are sent. The review shows what was added and removed. `--no-npx` leaves out the first part,
which changes the skills on this computer before you review them here. A version that you refused is not sent again. Your own edits in
Orbit stay until the skill changes on the computer, and the review then shows both. Orbit keeps the last five versions of a skill:
open the skill, choose a version, and go back.

### Bitwarden (optional)

`orbit-link vault` counts reused, weak and old passwords on your own computer and sends **only the numbers**. The endpoint
refuses a report with any other field, and Orbit has no way to open the vault. Items of an organization are left out. Do not
use it with an office account.

1. Install [Bitwarden's command line program](https://bitwarden.com/help/cli/), a version that knows `bw report password-health`,
   and run `bw login` once. For bitwarden.eu or your own server, run `bw config server <address>` before that.
2. `orbit-link setup` on the same computer, if you have not done it for Orbit Link.
3. In `worker/`: `node scripts/admin.mjs agent-token mac vault,skills` prints a token that can send these numbers and read the
   skill library, and nothing else (`skills-send` adds sending skills for review). Keep it with `orbit-link set ORBIT_COMPUTER_TOKEN`.
4. `orbit-link vault --no-send` shows what would be sent. `orbit-link vault` sends it. Bitwarden asks for the master password
   itself, and the vault is locked again at the end, also for other terminals. `--list` names the logins in this terminal only.
   `--leaks` also asks Have I Been Pwned about each password, with the first 5 characters of a hash.

Orbit cannot run `bw`, so it only reminds: after 30 days without a check, and when `--leaks` has never run or last ran
more than 30 days ago. A check without `--leaks` keeps the last leak result.

**What the Passwords page adds**

- Every check is kept, with the change since the one before, a trend line, a goal per number and a fix list you tick by hand.
- **Generator**: runs in the browser. Nothing it makes is sent or stored.
- **Password reminders**: an item's ID (or its web vault address), a label you type and a date. They join the attention
  list 7 days ahead. The label also shows in the Log, and agents that use Orbit can read the attention list, so do not
  put a site or user name in it.

**What Orbit holds:** the counts and when they were made, your goals and ticks, and the reminders above.
**What it never holds:** passwords, the master password, the Bitwarden session, site names or user names from the vault.

**Open in Bitwarden** on a reminder, a renewal or an MCP account holds only the ID of an item, on
vault.bitwarden.com or vault.bitwarden.eu.

For the planned browser extension, `GET /api/agent/vault` gives the latest counts to a token of scope `vault-read`.
See [extension.md](extension.md).

### Jev (optional)

1. Make a key at console.typesafe.ai/keys.
2. `cd worker && npx wrangler secret put ORBIT_JEV_KEY` and paste it there, nowhere else.
3. Open `/jev` in Orbit. Daily caps are under Settings > Modules > Jev.

Agents get `jev_decide` and `jev_usage` over MCP; `jev_decide` follows the approval rules of each agent.

### Mail (optional)

Mail uses the Gmail connections of the MCP hub, and needs `ORBIT_VAULT_KEY` (see MCP servers).

1. In the Google Cloud console, set the OAuth app's publishing status to "In production". While it is "Testing",
   Google ends every sign-in after 7 days.
2. MCP hub > Apps: connect Gmail once per mailbox.
3. MCP hub > Tools: approve `search_threads` and `get_thread`. Mail calls no other tool.
4. Mail > Accounts: add each connection and say if it is Personal or Work.

A work mailbox keeps sender, subject and date only (encrypted), and never reaches Jev. Check that your company allows
this before adding it (docs/adr/0001-work-mail-metadata-only.md).

### Databases (optional)

- Cloudflare: the numbers come from the Usage token (`ORBIT_CF_ANALYTICS_TOKEN`). To get D1 names, run
  `npx wrangler d1 list` and paste the output under Databases > Add database. That token needs no D1 permission.
- To list tables of another D1 or back it up, add it there with its database ID and a separate Cloudflare token
  with D1 Read. Orbit's own database needs nothing.
- Turso: `npx wrangler secret put ORBIT_TURSO_TOKEN` and `npx wrangler secret put ORBIT_TURSO_ORG`. Seeing the
  databases needs a token with scope `read`. Backups also need `db:create`, `db:delete` and `db:mint-token`:
  `turso auth api-tokens mint orbit --org <org> --scope read --scope db:create --scope db:delete --scope db:mint-token`
- Custom libSQL servers are added on the same page. Orbit runs only the statements shown there, and counts rows.

### Backups of D1 to Turso

- Every third day at 00:00 Jakarta time (17:00 UTC), and with Back up now. Each run makes a new database
  `<name>-backup-YYYYMMDD-HHmm` in the Turso group `default` (or the first one). Nothing is deleted on its own.
- Sessions, sign-in ceremonies and mail of work accounts are not copied. Stored credentials are copied as they are,
  encrypted: restoring them needs the same `ORBIT_VAULT_KEY`, which is not in the backup.
- The free Turso plan holds 100 databases. Ten are added a month, so Orbit warns at 80.
- A run is copied table by table by a Durable Object, so it is not one instant of the database.
- Restore: export the Turso database with `turso db shell <name> .dump > backup.sql`, make an empty D1 and load it
  with `npx wrangler d1 execute <new-db> --remote --file backup.sql`. Not tried yet.

## Today

The Today page needs no setup: it ranks what the other modules already stored, with the rules in
`worker/src/today-engine.ts`. No model is involved.

To plan around meetings:

1. MCP hub > Apps: connect Google Calendar.
2. MCP hub > Tools: approve `list_events`. Today calls no other tool and never writes to the calendar.
3. Today > Plan: pick the calendar and press Connect a calendar.

Orbit reads from the start of this month to 45 days ahead, every 15 minutes, at most 500 entries.

Notifications, on each phone or computer that should get them:

1. `ORBIT_VAULT_KEY` must be set. Orbit makes the signing key itself on first use.
2. Settings > Notifications > Your devices: press Notify me here, confirm with the passkey, allow the browser's question.
3. Send a test. On an iPhone or iPad, first add Orbit to the home screen and open it from there.

Outgoing calls go to `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.push.apple.com` or
`*.notify.windows.com`, and to no other address.

Optional, under Settings > Modules > Today: the working hours, minutes before a meeting, the morning message
(on Telegram when alerts are on, and on your devices), and an Ask Jev button for close calls (needs `ORBIT_JEV_KEY`; off by default).

## 7. Cut over

Dashboard > your zone > Workers Routes. If an `orbit.example.com/api/*` route with Worker "None"
exists from the earlier setup, delete it. Then add route `orbit.example.com/*` > Worker `orbit`.
Leave the DNS record and the VPS origin untouched.

Then install the agent (release workflow artifact `orbit-agent-linux-amd64`):

```sh
mkdir agent && tar -xzf orbit-agent-linux-amd64.tar.gz -C agent && sudo agent/install-agent.sh agent/orbit-agent
sudoedit /etc/orbit/agent.env
sudo systemctl enable --now orbit-agent && journalctl -u orbit-agent -n 20
```

## 8. Verify before touching the VPS app

Without logging in (all must be refused, normally a redirect or 403 from Access):

```sh
curl -sI https://orbit.example.com/ | head -1
curl -sI https://orbit.example.com/api/auth/state | head -1
curl -sI -X POST https://orbit.example.com/api/agent/devices | head -1
```

Signed in:

- Passkey login works; set the PIN, lock and unlock.
- Settings > Sources: every configured source is live, `tailscale` shows "sent by agent".
- The Log page reports the audit chain intact.
- Cloudflare dashboard > Workers > orbit > Logs: no `Exceeded CPU` or subrequest errors after a few cron runs.
- Stop the agent for 5 minutes: devices must turn stale, not stay online, and the services on the Apps page unknown.
- Apps: after two minutes every app has a state. An app that shows a content or HTTP error may need another
  address or field: open it and choose Edit.

## Roll back (one step)

Delete the `orbit.example.com/*` Workers route. Traffic goes to the VPS again, where the old server
is still running. CI never adds or removes routes, so a later merge can not undo the rollback.
Changes made on Cloudflare after the cutover are not copied back.

After a few good days: `sudo systemctl disable --now orbit` and remove its Caddy entry. Keep
`/var/lib/orbit` as a backup for a while. From then on, rollback is `npx wrangler rollback --name orbit`,
and D1 Time Travel covers the data.

## Upgrading an existing deployment

Merging to `main` applies new D1 migrations and then deploys; there is nothing to run by hand.
`0002_log_i18n.sql` adds the events table and two columns, and adds two yearly renewal reminders dated
2027-12-24 (the agent's Access service token and the GitHub token) unless similar ones exist. Change or
delete them in Renewal if your dates differ. Attention rows written earlier keep their old Indonesian
sentence until their source runs again.

Orbit Link adds a Durable Object. Cloudflare cannot roll back to a version from before it with `wrangler rollback`; revert
the commit and deploy instead, and keep `LinkHub` in the code and in `exports` of `wrangler.jsonc`.

`npx wrangler rollback` returns the code, not the schema. The previous version works with the newer
schema, but shows message codes for alerts until its sources run again.

## Limits to know

- On the Workers Free plan each request and cron run gets 10 ms of CPU and 50 outgoing requests.
  Each cron run fetches one source, at most 40 hostnames are checked, and GitHub covers the 15 most
  recently pushed repositories. If logs show CPU limit errors, move to the Workers Paid plan.
- D1 on the Free plan also has daily limits on rows read and written. Orbit is built for one owner and
  should stay well inside them; check D1 metrics after the first day.
- Certificate expiry comes from the Cloudflare API, because a Worker can not read a TLS certificate.
  Hosts outside Cloudflare show it as unknown.

## Office

**First check that your employer allows a copy of your work items outside the office.** Without that, stop here: the
page works, it just stays empty.

1. In Orbit, open Office, add the company and its tools. For Taiga paste one board, for GitLab your profile page.
2. Press **Connect your Mac**, then **Make the command**. It needs your passkey. Paste the command into Terminal. That is all.

The command holds a code that works once, for 10 minutes. It needs Go and does the rest by itself:

- trades the code for a token that may only write items of this one company, and cuts off the computer connected before;
- uses the Cloudflare Access service token that Orbit Link has on this Mac, only for the same address of Orbit. Without
  Orbit Link it asks for one;
- waits for the office VPN;
- opens the GitLab page for a token with name and scope (`read_api`) filled in, and refuses a token that can write;
- asks for your Taiga sign-in and lets you choose from your boards;
- tests each sign-in at once, keeps secrets in the Keychain, and starts now and at every login.

**A Mac that is set up already**, also one from before this command, needs no code. Update, repair or complete it with

```sh
GOPROXY=direct go run github.com/adityahimaone/orbit/cmd/orbit-office@main connect
```

It keeps every setting and secret that works. `orbit-office -dry-run` prints what would be sent and sends nothing.
`orbit-office uninstall` stops it. The log is `~/Library/Logs/orbit-office.log`.

**Titles and descriptions** are off for a new plugin. Office shows for each one whether they are sent, and why not. **Allow** needs
your passkey and is written to the audit log; the connector learns of it within a minute and reads again at once, so older
items are filled in. **Stop sending** deletes the ones Orbit has. Orbit also drops them itself while it is not allowed,
whatever a connector sends. `ORBIT_OFFICE_TITLES` is not used any more.

Settings are in `~/.config/orbit-office.env`. There is only one to set by hand: `ORBIT_OFFICE_VPN`. Empty: any VPN except
Tailscale. A network such as `10.8.0.0/24`: only the VPN that gives this Mac an address in it, which is stricter. `0`: no
check, for a computer inside the office. On Linux there is no Keychain, so secrets are in this file too.

**What leaves the Mac:** reference, status, project name, dates and the item's address. When allowed, also the title (with
branch and commit names) and the first 2,000 characters of the description. Each minute it says that it runs and
whether it reaches the tools.

**The VPN check.** Each connection to a work tool is checked after it opens and before anything is sent: if it does not go
through the VPN it is closed. This matters most for Taiga on plain `http://`, where the password would otherwise be readable
on any other network. Inside the VPN it is still readable between the VPN server and Taiga. Away from the VPN the connector tries one
connection a minute and Orbit shows the last data as old. A refused password is not tried again for 6 hours, so it can not
lock the account.

Taiga has no read-only account token, so the connector signs in with your password. It only reads, but the Keychain entry is
full access to that account.

## Browser for agents (orbit-browser)

The browser itself is the separate, private repository `orbit-browser`. Its README sets it up on a computer with
Docker. That computer's Orbit Link then shares it as the MCP server `browser`, and the Browser page appears once
Orbit has read its tools. In the MCP hub set the rule `browser/owner_*` to **ask**: those tools change what agents
may reach. `public_url` decides where the live view opens. With the default it opens only on that computer.

## Gateway (orbit-gateway)

The Gateway page shows what [orbit-gateway](https://github.com/adityahimaone/orbit-gateway) sends: providers,
combos, agent keys, resting provider keys, day totals and the last 100 requests. No key, prompt or answer is sent. Install and the
public `/v1` address are in that repository (`deploy/README.md`).

1. In `worker/`: `node scripts/admin.mjs agent-token gateway gateway` prints the token once.
2. Put it in the gateway's env file as the variable named by `orbit.token_env`, together with the `/api/agent`
   Access service token. The page fills within 15 minutes.

Changing settings from the page is off until the gateway's machine allows it: run the `orbit-gateway manage`
command shown under Settings in the folder of the gateway database, then restart the gateway. After that a
change to combos, budgets, limits, switches or agent keys is signed with a passkey, stored by the Worker
(migration `0066`) and fetched by the gateway within half a minute. The gateway checks the signature itself, so a
record forged or altered in D1 is refused. New agent keys are made in the browser and only
their hash is sent. Provider API keys and addresses are never editable here.

Provider keys can be added on the Providers page, and brought over from a 9Router database export. A key is
encrypted in the browser to the gateway's own key (the page shows its fingerprint, and `orbit-gateway manage`
prints the same), so D1 holds only the encrypted form. The export file is read in the browser and never
uploaded; it holds every key in the clear, so delete it afterwards. This needs the orbit-gateway version that
reports a `seal_key`.

"Test and get models" on a provider asks the gateway to try each key and to read the provider's list of models
(migration `0069`). The gateway picks it up with its next question, within 20 seconds. Names, prices, context lengths
and results come back, never a key. Importing models is a change like any other, signed with a passkey.

The bell tells when a provider rejects a key, a key has no credit or a low balance, a key of a tool used 80% or all of
its daily budget, and when every step of a combo has failed for over a minute. The gateway reports these within a
minute instead of waiting for its regular report. It also tells when
a key of a tool is used from a new country (for two days) and when 30 requests in an hour came with a wrong or
deleted key. This needs orbit-gateway with `checks` in its report.

Tools reach `/v1` with a gateway key alone: that path of the host bypasses Cloudflare Access, and a WAF rule drops
requests that carry no gateway key. Everything else of Orbit stays behind Access. Steps and the way back are in
`deploy/README.md` of orbit-gateway.

Agents reach the same pages as tools of the Orbit connection (`gateway_status`, `gateway_add_provider`,
`gateway_set_combo` and the others, migration `0067`). A tool that changes something only files a request:
it shows on the Gateway page and does nothing until you sign it with a passkey. No API key or agent key is
ever an argument or a result; you type keys on the page. Each tool starts as "ask first" under the agent
rules; set the `gateway_*` change tools to "allow" if signing on the page is approval enough.

The same pages can be served by orbit-gateway itself (`orbit-gateway ui on`). They are built from `web/standalone/` with `pnpm build:gateway`; `scripts/ui.sh` in orbit-gateway copies the result there. After a change to the Gateway pages, run it again and open a pull request there.

