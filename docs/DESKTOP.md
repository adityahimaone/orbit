# Orbit Desktop

Orbit in the status bar of a Mac or the tray of Windows: Today and Hub, a new card from any app, and the folder of a card in
your editor. On a MacBook Pro with a Touch Bar it also has a button there. The code is in `desktop/`: Rust with Tauri 2, and
pages in React that share colours, icons and some words with `web/`.

![Today, Hub and hidden titles](screenshots/desktop-app.png)

## Install

The app has no sign-in and no token. It talks to `orbit-link` on the same computer, so that comes first.

1. Install Orbit Link **5** or newer ([DEPLOY.md](DEPLOY.md#on-a-mac-or-a-windows-pc)) and run `orbit-link install`.
2. Download the `.dmg` (Mac with Apple silicon) or `-setup.exe` (Windows) of the newest `desktop-v*` release and compare it with
   `SHA256SUMS`.
3. The app is not signed by Apple or Microsoft, so the first start needs a yes:
   - Mac: open it once, then System Settings > Privacy & Security > **Open Anyway**.
   - Windows: SmartScreen > More info > **Run anyway**.
4. In Orbit: MCP hub > Computers > this computer > **Desktop app**: Read, or Read and act. This needs your passkey. Taking it
   back does not.

## How it works

```
app  --socket file of your user-->  orbit-link  --its outgoing connection-->  Worker (worker/src/desk.ts)
```

- The socket is `desk.sock` in the settings folder of Orbit Link, only for your user. It is no network port. Each request is
  one line of JSON, and so is the answer.
- The Worker checks each request again: the computer is on and allowed, agents are not paused, the module is on. Every change is
  in the log as `desktop:<computer>`. **Emergency** and deleting a passkey take the permission away from every computer.
- Nothing from Orbit is written to disk. The settings of the app are.
- Subjects and senders of mail never reach the app.
- Offline, "later", "done" and new cards wait in memory and are sent later. An answer or a stop is never sent later, because by
  then it could be about something else. Quitting shows how many are not sent.
- After five minutes without input, or after sleep, the pages, the status bar and the Touch Bar get counts and no titles until
  Touch ID or Windows Hello. This keeps an open desk private. It does not protect against a program that runs as your user,
  because that can ask `orbit-link` too.
- An agent's question can be answered here without a passkey, but only with one of the answers that the agent offered. Your own
  words, and starting a run, need Orbit in the browser.
- A change of `link.json` that waits for a yes can be applied here after Touch ID or Windows Hello.

## Modules

A module is one file in `desktop/src-tauri/src/modules/` with what it says in the status bar, its keys on the Touch Bar and
the requests it may make, plus one line in the list in `mod.rs` and its words in `desktop/src/words.ts`. Each one can be turned
off, and then its requests are refused before they leave the app.

The status bar says one thing, the first that applies: no connection, a meeting within 30 minutes, an agent asks, something
is down, an agent works.

## Touch Bar

A button that stays in the Control Strip needs two interfaces that Apple does not document (`DFRFoundation` and the system
modal Touch Bar). All of that is in `mod private` in `touchbar.rs`. Each call first checks that it still exists. Without it, the
bar shows Orbit only while a window of Orbit is in front. A test tells in CI when a new macOS drops it. For the same reason the app
cannot be in the App Store.

## Work on it

```sh
cd desktop && pnpm install
pnpm dev                 # the pages alone in a browser, with made-up data: localhost:5180/?w=popover&state=offline
pnpm tauri dev           # the app
pnpm test && (cd src-tauri && cargo clippy --all-targets && cargo test)
```

`?w=` is `popover`, `capture` or `main`. `src/mock.ts` lists the other switches. `ORBIT_LINK_DESK` names another socket file.

## Releases

`.github/workflows/desktop-app.yml` runs only when something in `desktop/` changes. A pull request gets installers as artifacts. A
merge to `main` makes the release `desktop-v<version>`. The version is in `desktop/src-tauri/tauri.conf.json`: raise it with
each change of the app, or the check of the pull request fails.

Orbit Link has its own releases (`v*`): Actions > release > Run workflow, with the version.
