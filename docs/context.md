# Context and memory

The page **Context** holds who you are, how agents should work with you, and what they have learned. The files
live in your Obsidian vault and stay the master copy. Orbit reads them through `braind` over Orbit Link and keeps
a copy, so that agents still get them while that computer is off.

## The files

One folder, `40-Agents/Context/` unless you choose another. Only these six files are read.

| File | Holds |
| --- | --- |
| `USER.md` | Who you are |
| `PERSONA.md` | How agents should work with you |
| `memory/preferences.md` | Preferences, always in the pack |
| `memory/decisions.md` | Decisions |
| `memory/facts.md` | Facts |
| `memory/projects.md` | One `## name` section per project |

A memory is one list line. Orbit adds the date, who suggested it and an id:

```md
- Short answers. <!-- 2026-12-25 · Claude Code -->  ^m-1a2b3c4d
```

Add `#pin` to put a line in every pack. Lines under `## Archive` are kept but never handed out. A replaced line
moves there.

## Set up

On the computer that runs `braind`. Keep the token in the two files below, never in a chat.

1. In `/etc/braind/braind.toml`, add an agent that sees only this folder. Restart `braind`.

   ```toml
   [[agents]]
   id = "orbit-context"
   token = "<openssl rand -hex 32>"
   read_prefixes = ["40-Agents/Context/"]
   write_prefixes = ["40-Agents/Context/"]
   can_propose = false
   ```

2. Put the same token in `/etc/orbit/link.env` as `BRAIND_CONTEXT_TOKEN=...`.
3. Add a server to `/etc/orbit/link.json`:

   ```json
   { "name": "notes-context", "socket": "/run/braind/brain.sock", "bearer": "BRAIND_CONTEXT_TOKEN",
     "tools": ["get_note", "write_memory"] }
   ```

4. In Orbit: MCP hub > Computers > **Use** next to `notes-context`, and accept its tools. Agents do not need this
   server ticked.
5. Put `USER.md` and `PERSONA.md` in the folder. The page Context has starter text to copy.
6. Context > choose the server and the folder > **Save**. This asks for your passkey.
7. Give each agent the **Orbit** connection, and add to its own instructions:
   `At the start of a session, call context_get with the project name.`

Writing needs a `braind` whose `write_memory` accepts `expected_sha256`
([obsidian-living-brain PR 1](https://github.com/adityahimaone/obsidian-living-brain/pull/1)). With an older one
everything else works, and an approved line can be copied into the note by hand.

A separate read-only `notes` server, as in [DEPLOY.md](DEPLOY.md), is how agents search the rest of the vault
and how the pages below see it. Leave the folders with work and private notes out of its `read_prefixes`: titles
of what it may read are cached in Cloudflare.

## Vault and Sync

These need a `braind` with the tools `vault_status`, `vault_map` and `request_sync`.

1. In `braind.toml`, add `can_request_sync = true` to the agent behind `notes` if **Sync now** should work.
2. In `link.json`, the `tools` of the `notes` entry need `get_note`, `search_memory`, `vault_status`, `vault_map`
   and `request_sync`.
3. In Orbit: MCP hub > Computers, open `notes` and accept the new tools.

| Page | Shows |
| --- | --- |
| Overview | Suggestions waiting, sync in one line, when each agent last read its context, a preview of the pack |
| Memory | Search and filter, add a line, archive one, "still true?" after 90 days, lines that look alike |
| Vault | Folders, a note (read only) with its links, the whole graph. Cmd+K searches notes |
| Sync | How far each device is, **Sync now**, what waits in Living Brain |

- Only folders, titles and links are cached. The text of a note is fetched when you open it and never stored.
- Orbit drops folders named `keys`, `finance`, `work` or `personal`, at any depth, whatever the token allows.
- Editing stays in Living Brain; every note has a link there.
- Agents can never call `request_sync` through Orbit.
- Adding, confirming and archiving a memory asks for your passkey and needs the guarded `write_memory`.
- While the computer is off, the tree and graph show the last copy, and notes can not be opened.

## What agents can do

| Tool | Does |
| --- | --- |
| `context_get {project?}` | The pack: persona, profile, preferences, pinned lines and that project. At most about 8,000 characters. |
| `memory_search {query, kind?, project?}` | Word search over the copy. |
| `memory_propose {text, kind, reason, project?, replaces?}` | Puts one line in your queue. Writes nothing. |

## Rules

- Agents never write. `write_memory` on the chosen server is blocked for every agent, whatever the hub rules say.
- Approving asks for your passkey. Orbit reads the file again, adds the line and sends the hash of what it read.
  `braind` refuses when the file changed in between, so your own edit wins. Press **Write** to try again.
- A suggestion is refused when it looks like a secret, names the office, or is not a single line.
- A suggestion is marked when the agent had just read text written by others.
- A file that looks like it holds a secret, or is over 64 KB, is not copied.
- The folders `keys`, `finance`, `work` and `personal` cannot be chosen.
- The copy is left out of the D1 backup to Turso. The vault is the backup.

## Cost and limits

Measured on 2026-12-25 on a local `workerd` with 300 memory lines (41 KB). Times are only good for comparing.

| | |
| --- | --- |
| `context_get` | 8.4 KB, median 85 ms including hub auth and logging, 11 rows read, 5 written, no call to the notes computer |
| `memory_search` | 3.2 KB, median 79 ms, 12 rows read, 4 written |
| Sync, every 5 minutes | 6 reads in parallel. With `vault_status` shared, files are read only when the vault changed, and at least every 30 minutes |
| While the computer is off | Agents get the last copy, with `last_sync`, marked stale after 30 minutes |

At 288 syncs a day this is about 1,700 Link requests a day.

Not built: meaning-based (vector) search, which needs Workers AI and Vectorize bindings that the deploy token may
not create. Search is by words.
