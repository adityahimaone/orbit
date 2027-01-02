# Orbit Desktop

Orbit in the status bar of a Mac or the tray of Windows: Today and Hub, a new card from any app, and the folder of a card in
your editor. On a MacBook Pro with a Touch Bar it also has a button there. On a Mac it also watches the computer, cleans it and
sets the fan: [Orbit Care](CARE.md). The code is in `desktop/`: Rust with Tauri 2, and
pages in React that share colours, icons and some words with `web/`.

![Today with the timer, Hub and hidden titles](screenshots/desktop-app.png)

## Install

The app has no sign-in and no token. It talks to `orbit-link` on the same computer, and brings one along.

1. Download the `.dmg` (Mac with Apple silicon) or `-setup.exe` (Windows) of the newest `desktop-v*` release and compare it with
   `SHA256SUMS`.
2. The app is not signed by Apple or Microsoft, so the first start needs a yes:
   - Mac: open it once, then System Settings > Privacy & Security > **Open Anyway**.
   - Windows: SmartScreen > More info > **Run anyway**.
3. On a new computer the app opens **Set up**. It asks for the address of Orbit and the Access service token, shows the public
   key to add in MCP hub > Computers, and starts Orbit Link now and at every login. The token goes to `orbit-link` and from there
   into the Keychain (Mac) or a file that only your Windows user can decrypt. The app keeps no copy.
   On a computer that was set up before, with the app or with `orbit-link setup`, nothing has to be done: when the app starts, and on
   **Start it**, it replaces an Orbit Link that is older than its own, starts one that is stopped, and puts back one that no longer
   starts at login. While it stays stopped the app tries again after 1, 5 and 15 minutes, then every hour. To keep Orbit Link off,
   switch off its module in the app. Being on the tailnet is not enough for this: the address and the Access token are never taken
   from Tailscale. It leaves it alone while it is paused or an agent works; **This computer** offers the update then. An Orbit Link
   from before the app could ask can not say whether an agent works, so it is replaced.
   **From a computer that is connected already**: on that one, **This computer** > **Set up another computer** lists your other Windows PCs
   and Macs that are online in Tailscale. After Touch ID or Windows Hello it sends the address and the Access token and shows a
   code. On the new one press **Wait for it** and type the code. This needs **Send Files** in the Tailscale admin console, on
   General settings. The public key still has to be in MCP hub > Computers.
4. In Orbit: MCP hub > Computers > this computer > **Desktop app**: Read, Read and act, or Act and write. This needs your passkey. Taking
   it back does not.

## How it works

```
app  --socket file of your user-->  orbit-link  --its outgoing connection-->  Worker (worker/src/desk.ts)
```

- The socket is `desk.sock` in the settings folder of Orbit Link, only for your user. It is no network port. Each request is
  one line of JSON, and so is the answer.
- The Worker checks each request again: the computer is on and allowed, agents are not paused, the module is on. Every change is
  in the log as `desktop:<computer>`. **Emergency** and deleting a passkey take the permission away from every computer.
- One file, `kept.bin` in the settings folder, holds the last thing the app read, what waits to be sent and the timer. It is
  encrypted: on a Mac with a key in the Keychain, on Windows by DPAPI. What was read is dropped after seven days, and when Orbit
  takes the permission away. General > **Remember when Orbit quits** turns it off and deletes it.
- A setup for another computer is a file that `orbit-link` locks (AES-256-GCM, a key from the code with 600,000 rounds of PBKDF2).
  Tailscale puts it into Downloads there. It opens for 15 minutes and only with the 12 letters and digits of the code, which
  are never sent. The code also keeps a stranger's file from connecting a computer to another Orbit. Being on the tailnet
  alone gives nothing. Both computers then use the same Access token, so withdraw it when one of them is lost.
- Subjects and senders of mail never reach the app.
- Offline, "later", "done" and new cards wait and are sent later. An answer or a stop is never sent later, because by
  then it could be about something else. Quitting warns only when the file above is off.
- After five minutes without input, or after sleep, the pages, the status bar and the Touch Bar get counts and no titles until
  Touch ID or Windows Hello. This keeps an open desk private. It does not protect against a program that runs as your user,
  because that can ask `orbit-link` too.
- With **Read and act**, an agent's questions can be answered with the answers that it offered. Your own words need **Act and write**,
  because words can tell an agent to do anything its run allows, and nobody asks for a passkey here. The log says when an
  answer had own words, not what they were. Starting a run needs Orbit in the browser.
- A change of `link.json` that waits for a yes can be applied here after Touch ID or Windows Hello.

## What else it does

- **Lid closed** (Mac only, off by default): the switch **Lid closed** on the page Computer. While the Mac is kept
  awake for a run, closing the lid does not stop it. It needs the helper (asked once for the password), which runs
  `pmset disablesleep 1` for 90 seconds at a time: when the app quits, crashes or is removed, sleep comes back. Only on
  power unless **Lid closed on battery** is on, never below 20%, and not above 90 °C. A Mac that is shut down, or that
  you put to sleep from the Apple menu, runs nothing. **Ready while charging** (off by default) holds the lid without a
  run too, while on power, so that a run can be started from away.
- **Focus**: a timer for one item of Today, in the popover, the status bar and the Touch Bar. It pauses during sleep. Orbit gets the
  key of the item and the minutes. After three finished items of one sort, Today plans with their median instead of its guess. A
  size on the card (`2h`) wins.
- **Approvals**: a call of an agent that waits for a yes shows in Hub, the status bar and the Touch Bar, with the agent and the tool but
  without its arguments. Deny works from the app. A yes is given in Orbit, where the arguments are.
- **Notifications** for a meeting, an approval, a question, a run that ended, an urgent problem, a renewal, a change of `link.json`,
  a new version, the end of the timer and what the computer itself has to say, with buttons. The page **Notifications** has a
  switch for each kind, how early a meeting is told (1, 5, 10 or 15 minutes), quiet hours (22:00 to 07:00 at first), a pause of an hour (also in
  the icon's menu), names off and sound. What comes in quiet hours or a pause waits and comes as one summary. A meeting that was
  read before is told while Orbit is offline too, and says when the calendar was read. While titles are hidden they name nothing. If the browser on the same
  computer has Orbit's notifications too, you get both: turn that device off in Orbit.
  Quiet hours let meetings through unless you turn that off.
- **The list of notifications** (the bell in the dropdown) keeps 30 days of them, encrypted with the rest of what the app keeps.
  A meeting, approval, question, alert or renewal stays unread until you open or close it, or the thing is over; a meeting that
  passed stays as missed. This also catches what the system did not show.
- **Several computers**: only the one that was used last makes meetings, approvals and questions heard; the others keep them in
  the list. What you close on one is closed on the others within about a minute. Without a connection a computer always rings.
- **Testing and delivery**: the page Notifications says whether the system allows them, when one was last handed over and why the
  last one failed, and sends a test of any kind. One that the system refuses is tried again up to five times. On Windows a
  meeting, approval or question stays on the screen until it is answered.
- **The dropdown** stays made while it is closed (General, **Keep the dropdown ready**), and is shown only once its page has
  something to draw. General shows how long the last openings took, new window and ready window apart. The numbers stay on the computer.
- **Selected text** (off by default): the key for a new card brings the selected text along. A Mac asks for Accessibility access,
  and again after each update, because the app is not signed by Apple.
- **Exit node**: which one Tailscale uses on this computer. Only the local `tailscale` program is asked. Orbit does not hear of it.
- **Updates**: once a day the app asks GitHub for the newest `desktop-v*` release. Nothing is installed until you press Install.
  The download has to match `SHA256SUMS` of the same release. That protects against a broken download, not against someone who can
  publish releases in this repository.

The **command bar** (`Ctrl+Alt+K`, another key or none in General; also in the icon's menu) is a small window with a
search field: a new card, scan for junk, the fan modes, the pages of the app and of Orbit on the web. Text that fits no
entry can be saved as a card. It goes away with Esc or a click elsewhere.

**Developer** (a page of the window): AI tokens and cost of every computer for today and 30 days with the monthly
subscriptions (from Orbit, without names of computers, models or projects; needs the Costs module and access for this
computer), and on a Mac the listening ports, each with Stop, and the running containers.

**Rules**: when an agent works here, on battery, at 85 °C, under 10 GB of disk or around a meeting, then set the fan
(Cool, Balanced or Quiet), keep awake, hold notifications or tell. The fan rules of the page Fan come first. None
exists until you add one.

The widgets of the Mac tab can be hidden one by one in General. In the popover `⌘1` to `⌘3` change the tab, `⌘N` makes a card and
`⌘,` opens the window (`Ctrl` on Windows).

**Privacy and prompts** (in General) has the switch for Touch ID or Windows Hello after a break. Turning it off asks once
more. A change of `link.json` and sending the setup to another computer always ask. Passkeys are not asked in the app: what
needs one in Orbit is set there, in Settings > Security > Passkey locks.

## Free RAM

Memory comes back only when an app quits, so Free RAM lists the apps that use the most, quits the ticked
ones as their own menu would, waits up to 20 seconds, and reports the memory in use before and five
seconds after. An app still open may be asking about unsaved work: it can be force quit, after a second
confirmation. Orbit, the file browser and terminals are never offered.

Automatic rules are off until turned on. They act only when memory pressure stays high for two minutes,
only on ticked apps, only between 09.00 and 22.00, at most so often and so many times a day. A
notification comes 30 seconds before, with Cancel. The app in front, call apps and any time with a
meeting in the calendar are left alone, and nothing is forced. History stays on the computer (`ram.json`).

## Cards of the menu bar

![A card grows out of the menu bar item, another one joins it, and both go back](screenshots/desktop-cards.gif)

On a Mac a notification is a card that grows out of Orbit's place in the menu bar and goes back into it. The window (`cards`) never takes the
keyboard. At most three cards show, the rest is a line that opens the Hub. A card with something to decide stays: a meeting until it ends, an approval until it ends,
a question until it is answered. The others leave by themselves after 8 or 12 seconds, and the pointer on a card stops that clock.

The outline is one line (`src/blob.ts`), drawn for each frame of 620 ms and not at all after that. It is longer than DESIGN.md allows for motion, at the owner's wish.
With reduced motion a card only fades.

macOS tells no app whether a Focus is on, and a window of an app is not held back by it. So Orbit reads the file in which macOS keeps
it, which needs **Full Disk Access**. While a Focus is on, or when it cannot be read, the notification goes to macOS, which
then decides. The page Notifications says which of the two is used now. Apple does not document that file, so a new macOS can end this, and the access probably has to be given again after each update of the app. macOS notifications are what is left then. Windows always uses its own.

## Modules

A module is one file in `desktop/src-tauri/src/modules/` with what it says in the status bar, its keys on the Touch Bar and
the requests it may make, plus one line in the list in `mod.rs` and its words in `desktop/src/words.ts`. Each one can be turned
off, and then its requests are refused before they leave the app.

The status bar says one thing, the first that applies: no connection, a meeting within 30 minutes, an agent asks, something
is down, an agent works. On a Mac it can show live values of the computer instead ([Orbit Care](CARE.md)): an amber dot beside
them says that something needs you, and a meeting takes their place 10 minutes before it starts. Both can be turned off.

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

`?w=` is `popover`, `capture`, `command`, `cards` or `main`. `src/mock.ts` lists the other switches. `ORBIT_LINK_DESK` names another socket file.

## Releases

`.github/workflows/desktop-app.yml` runs only when something in `desktop/` changes. A pull request gets installers as artifacts. A
merge to `main` makes the release `desktop-v<version>`, with `orbit-link` built from the same commit inside
(`tauri.release.conf.json`). A build on your own computer has none, unless you put it in `src-tauri/binaries/` or name one in
`ORBIT_LINK_BIN` (debug builds only). The version is in `desktop/src-tauri/tauri.conf.json`: raise it with
each change of the app, or the check of the pull request fails.

## When it does not connect

The app says why under **Orbit Link is not running**, or in **This computer**, with the end of `link.log`. Orbit Link keeps
answering the app while its address, Access token or `link.json` is wrong, and goes on by itself once that is corrected.
**Enter the connection again** opens the three values. `desktop/src-tauri/try-link.sh` repeats these cases in CI on a real Windows and
a real Mac.

Orbit Link has its own releases (`v*`): Actions > release > Run workflow, with the version.
