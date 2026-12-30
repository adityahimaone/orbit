# ezlink: connect an app to Orbit like pairing a device

Brainstorm, 2026-12-30, approved the same day with the three defaults of section 10. **Phase 1 is built** (setup:
"Connect an app without a token" in [DEPLOY.md](DEPLOY.md)); phases 2 and 3 are not. Sections 1 to 8 are the design as it
was proposed. Phase 1 was run end to end on a local Orbit, not on live Orbit or a Mac.

## Recommendation

**Do not deliver secrets better. Stop delivering them.** A computer that runs Orbit Link already has an identity Orbit
trusts (an Ed25519 key, added with your passkey) and a background program in your login session that holds the Access
token. Let apps on that computer reach the hub **through that program**:

```
app ── orbit-link call --app herdr ──┐
app ── orbit-link mcp herdr (stdio) ─┼─ local socket ─ orbit-link (running) ─ HTTPS, signed with the computer's key ─ Orbit
```

Connecting an app is then: **Orbit > MCP hub > Agents > Connect app > computer + app > passkey.** No code, no token, no
Keychain write, no paste. A pairing code is only needed for a computer that Orbit does not know yet.

Tailscale identity does **not** remove any of this. Orbit is a Cloudflare Worker and is not on the tailnet (section 3).

## 1. What exists today

| Piece | What it does | Gap for this goal |
|---|---|---|
| MCP hub > Agents | One address per agent, token shown once and stored as a hash, `only_tools`, expiry, off switch, call log, last used | Making one gives you values to carry by hand |
| Tool rules | allow / ask / block, **per tool for all agents**; a new tool is unreviewed | A new app needs rules ticked first |
| Access for `/mcp` | Service token, a second Access application | Two more values per computer |
| `orbit-link set` + Keychain | Hidden input, verified write | Fails from SSH (exit 36): no GUI session |
| `orbit-link call` | Reads `ORBIT_MCP_URL`, `_TOKEN`, `_ACCESS_ID`, `_ACCESS_SECRET` | One identity per user account; every app shares `terminal`'s rights |
| Orbit Link identity | Ed25519 key per computer, public key added with passkey; signature bound to Orbit's address and time | Signs the connection only, not requests |
| Local socket (`desk`) | The desktop app asks Orbit through the running `orbit-link`, with no token of its own | Not offered to other apps; 25 s timeout and 64 KB input limit are too small for tool calls |
| One-time code (Office) | 12 characters, 10 minutes, single use, hashed, rate limited, passkey to make | Office connector only |
| Desktop app handover | Encrypted setup file plus code moves address and Access token to your other computer | Between two computers you already own |

Connecting Herdr today: add an agent, set three tool rules, copy four values, run `orbit-link set` four times in a GUI
terminal. About ten manual steps and one secret on screen. Target: **two** (Connect, passkey).

## 2. Pairing options

| Option | Steps | Secrets moved | Verdict |
|---|---|---|---|
| A. Orbit shows a code, app redeems it for URL + token + Access values | 3 | Token and Access secret cross the network and are stored per app | Solves copy-paste, keeps four secrets per app |
| **B. App is bound to an enrolled computer; calls go through `orbit-link`** | **2** | **None** | **Recommended** |
| C. `orbit://pair?...` deep link or QR | 2 to 3 | As A | Any web page can open a deep link, and no handler is registered today. QR helps only a phone, which uses the PWA, not an agent |
| D. Tailscale identity | 1 | None | Needs Orbit, or a proxy for it, on the tailnet (section 3) |

### How B works

1. In Orbit: **Connect app**, pick a computer and an app preset, confirm with the passkey (existing lock `tools.agents`).
   The dialog lists the tools the app will get and each tool's current rule.
2. Orbit creates an agent bound to (computer, app), for example `herdr` on `macbook`. It has no token.
3. Orbit asks the computer over the Link connection to **prove it**: `orbit-link` makes one real read call
   (for Herdr, `orbit/kanban_boards`) through the same path the app will use.
4. The dialog turns green with the proof: "3 boards, 640 ms, orbit-link version N, just now". A failure names the step:
   computer offline, `orbit-link` too old, tool blocked, Access refused.

The other direction, from a terminal (`orbit-link pair herdr`), creates a pending request that shows in Orbit for your
passkey. That is a device flow without a code: the request comes from the computer's key, so it cannot be redeemed by the
wrong machine. One pending request per computer and app, gone after 10 minutes. Phase 2.

### What a signed request needs

Today's signature covers only Orbit's address and the time. A hub request must also cover the path, the app name and a hash
of the body, with a nonce and a five minute window, as the Link connection allows. It goes to a new route under `/api/agent/`, so the existing Access
application covers it, and then through the same rules, approvals, limits and log as `/mcp/<agent>`.

Two alternatives were rejected. Relaying over the WebSocket, as the desktop app does, keeps the Durable Object busy for up
to 45 s per call, and a tool that lives on the same computer would make that object call itself. Putting an agent token in
the Keychain for each app brings back the secret, the SSH failure and the rotation.

## 3. Tailscale

| Claim | Fact |
|---|---|
| Identity headers can sign an app in | Only `tailscale serve` adds them, in front of a node on your tailnet. Orbit is not one. They are also **absent for tagged devices**, which servers usually are ([docs](https://tailscale.com/docs/features/tailscale-serve)) |
| The Worker can reach the tailnet | Workers VPC reaches private networks through Cloudflare Mesh or Tunnel, **outbound from the Worker** ([docs](https://developers.cloudflare.com/workers-vpc/examples/connect-to-cloudflare-mesh/)). It does not let a tailnet machine arrive with its Tailscale identity |
| `tsnet` inside `orbit-link` | A second node per computer and a much larger program, to reach a server that is not there |

| Endpoint | Good | Cost |
|---|---|---|
| **Public + Access + computer signature** (recommended) | Works from any network; no server of yours in the path | Depends on Cloudflare |
| Tailnet only | Identity from Tailscale | The hub must move off Workers, or a VPS proxies it and becomes a new trusted part that can speak for any machine |
| Both | Fallback | Two sign-in paths to keep secure, and the weaker one decides |

The public endpoint stays behind Cloudflare Access. Nothing bypasses it. Tailscale stays what it is today: how Orbit and
your computers find **each other's devices**, matched by name.

## 4. Per-app credentials and rules

- One agent per app per computer. Revoke = remove it; the next call fails. Switch off = the existing toggle.
- A preset is a small entry in `web/src/agentClients.ts`: connections, `only_tools`, the proof call. Herdr:
  `orbit/kanban_boards`, `orbit/kanban_cards`, `orbit/kanban_card`.
- Rules are shared by all agents. The Connect dialog may set **unreviewed, read-only** Orbit tools to allow, listed by
  name under the same passkey. It never changes a tool you already set to ask or block, and never a write.
- No rotation, because the app holds nothing. To replace a computer's key, add the computer again.
- No hard expiry by default. Unused for 30 days shows in Security Center, as idle tokens do today.
- The hub's limit of 20 agents is enough for about two computers with eight apps and needs raising later.

**What this does not give.** All apps run as your user, so any of them can ask `orbit-link` under another app's name. The
name gives attribution, rules and a revoke switch, not a sandbox. Today is the same: any program of yours can read the
Keychain items that `orbit-link` saved. So presets stay small, and dangerous tools keep asking for your passkey.

## 5. The contract for any app

No SDK. An app needs one of these, and both are things agents already speak:

| App can | It does |
|---|---|
| Run a command (Herdr mods, scripts) | `orbit-link call --app NAME orbit/kanban_boards` |
| Use a stdio MCP server (Claude Code, editors, DSH, T3 Code) | `{"command": "orbit-link", "args": ["mcp", "NAME"]}` |

`orbit-link` is the broker: it holds the identity and the Access token; the app holds nothing. That covers the Mac and
Windows. A VPS service needs the socket opened for its user, which is not designed yet. Cloud agents with no computer of
yours (claude.ai and the like) keep the existing **Browser sign-in**.

Without `--app`, `orbit-link call` behaves as today, so nothing already connected breaks. With `--app` it never falls back
to the Keychain token.

## 6. Proof and health

- Pairing is done only after the proof call succeeds.
- The agent page shows last success, last error code and last used, written by the calls themselves (the call already
  updates the agent's row). **No new polling, no cron work**, so no new D1 load.
- **Test** runs the proof again on demand. A failing app shows in the Attention list only after real calls fail.

## 7. Failure modes

| Case | What happens |
|---|---|
| Keychain write from SSH | Not on this path: nothing is written. The running program holds the Access token in memory, and SSH sessions of your user can use its socket (to verify on the Mac) |
| Token shown once and lost | There is no token |
| Expired or reused code (new computer, request) | Refused; make a new one. Nothing half-created stays |
| Wrong machine | The dialog names the computer; the proof runs on that one |
| Same app connected twice | Unique (computer, app): the second time reconnects the first |
| Mac offline or asleep | "Waiting for macbook"; the proof runs when it connects. Calls are never queued |
| `orbit-link` not running | The app gets one line: run `orbit-link start` |
| `orbit-link` too old | The dialog says so before the passkey |
| Request replayed | Nonce and time window |
| All agents paused, hub off | Same refusal as today |
| Orbit taken over | It could already bind apps. It gains nothing on the computer: this path only goes **from** the computer to the hub |

## 8. A new computer

Still manual today: three values in `orbit-link setup`, then paste the public key into Orbit. A one-code version needs
the new computer to reach Orbit **before** it has the Access token, so one of:

1. a public `/api/pair` route that bypasses Access, accepting only a single-use code (new public surface), or
2. keeping the desktop app's handover file for the Access token, and only making the key step a link you approve.

Option 2 is recommended: you add a computer rarely. Separately worth fixing: `docs/DEPLOY.md` has the VPS agent and Orbit
Link share one Access service token. One per computer makes revoking a computer complete.

## 9. Phases

| Phase | Contents | Done when |
|---|---|---|
| 1 | Signed hub route, `--app`, hub call over the local socket, Connect app dialog with proof and Test, presets for Herdr and terminal | Herdr lists boards after one click and a passkey, and fails right after removal |
| 2 | `orbit-link mcp NAME`, `orbit-link pair NAME`, presets for Claude Code, DSH, T3 Code, editors | An editor uses the hub with no value pasted |
| 3 | New computer in one approval, one Access token per computer, VPS services | A fresh machine is connected without copying a secret |

Tests in phase 1: wrong signature, stale time, replayed nonce, changed body, removed or switched-off agent, disabled
computer, app not paired, preset never loosening a rule.

## 10. Decisions

All three defaults were approved on 2026-12-30.

1. **Build on "apps go through `orbit-link`" (option B)?** Default: yes.
2. **May Connect set unreviewed read-only Orbit tools to allow, for all agents, in the same passkey step?** Default: yes.
3. **New computer: keep handover plus approval (no new public route)?** Default: yes.
