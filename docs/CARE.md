# Orbit Care

Monitor, cleaner and fan control, inside [Orbit Desktop](DESKTOP.md). The work is in `desktop/care/` (crate
`orbit-care`). The fan and the menu bar values are for a Mac; Windows has the rest since 0.8 (see [Windows](#windows)).

![The Mac tab of the popover](screenshots/care-popover.png)

## What it does

| Module | What |
|---|---|
| `monitor` | Processor, memory and pressure, network, disk, battery, temperature and fans. A tab in the popover (first by default; General has the order and which tabs show), with the fan’s mode, the page **Mac** with 24 hours of history and the heaviest apps, and live values in the status bar (the page **Menu bar**: stacked, one line, columns or graph, each with a picture of what it draws and how wide it is; `auto` shows the one thing that matters now). Warnings for a full disk (under 10 GB), critical memory pressure, battery health under 80% and a fan the helper took back. |
| `care` | **Cleaner** (caches, logs, old installers, Trash, browser caches, Xcode, package managers, resting `node_modules` and `target`, finished git worktrees), **Files** (large, doubles, a map of one folder), **Apps** (uninstall with leftovers), **Tools** (free memory, flush DNS, rebuild Spotlight, Homebrew and Docker cleanup, speed test, traffic per app, startup items). |
| `fans` | Auto (macOS), manual, full burst, quiet, balanced, cool and an own curve. Optional rules while an agent works or on battery. In the popover the modes are one row, with a slider for a manual speed. On the page Fan they are steps from gentle to full, and eight notches set the speed. Keys on the Touch Bar, and in the menu of the status bar icon (right click). |

Each module can be turned off under General, and then its commands are refused.

Values chosen for the status bar stay there. When something needs you, an amber dot comes beside them and the tooltip says what.
A meeting takes their place 10 minutes before it starts.

![The page Menu bar](screenshots/desktop-menubar.png)

**Free RAM** in the popover lists the three apps that use the most memory, each with Quit. An app with unsaved work asks by itself. It
does not empty caches: macOS gives those back when an app needs them, so that number would only look better.

## Windows

| Part | On Windows |
|---|---|
| Monitor | Processor per core, memory (high from 85%, critical from 95%), disk, network, battery, the heaviest apps with **Quit** (it closes their windows, so unsaved work asks). The values are in the tooltip of the tray icon. |
| Cleaner | Temporary files older than two days, crash dumps and error reports older than a week, installers in Downloads (unticked), Chrome, Edge, Brave and Firefox caches, npm, pnpm, NuGet, Go, Cargo, Gradle, pip and Playwright caches, resting `node_modules` and `target`, finished worktrees. |
| Files | Large, doubles and the map. Files go to the Recycle Bin and are put back from there. OneDrive folders are not walked into, so nothing is downloaded by looking. |
| Apps | The installed programs; **Uninstall** starts the program's own uninstaller. |
| Tools | Flush DNS, empty the Recycle Bin, prune the Docker build cache, what starts at sign in (your own entries switch as in Task Manager). |
| Developer | Listening ports (stopping one ends the process), Docker containers. |

Not on Windows: temperature, graphics load and fan (Windows gives them only to a driver of the board's maker), battery
health, the speed test, traffic per app, `purge`, the Spotlight and Homebrew tools, the Touch Bar, and text beside the clock.
No part of it runs as administrator. It has not been tried on a PC by hand; CI reads the real Windows of its runner.

## Rules of the cleaner

- It only acts on paths that its own scan offered. A path typed into a request is refused.
- `guard.rs` has the list of what is never touched (keys, keychains, Mail, iCloud and cloud folders, Orbit's own folders,
  `.env*`, GlazeClip, photo libraries). It is checked on the real path, after links, at the scan and again before each move.
- Your own files go to the Trash and can be put back from the history. Only caches that are built again are deleted.
- A browser that is open keeps its cache. A worktree is offered only when it is clean, its commit is on another branch and it
  holds no ignored `.env`.
- Full Disk Access is needed to see the Trash and Safari. The app says what it could not read.

## The helper

Writing a fan speed, `purge`, the DNS cache and the Spotlight index need root. `orbit-helper` does only these. It is installed
from the page **Fan** after the password prompt of macOS:

- `/Library/PrivilegedHelperTools/space.adityahimaone.orbit-helper` (root:wheel, checked by SHA-256 while it is copied)
- `/Library/LaunchDaemons/space.adityahimaone.orbit-helper.plist`
- a socket file in `/var/run` that only your user can open. It takes a few fixed requests in one line of JSON, no commands.

macOS gets the fans back when the app quits or says nothing for 10 seconds, when the processor stays at 95 °C or more for
10 seconds, when the temperature cannot be read, when the SMC refuses a write, when the time of a burst is over, and when the
helper stops or starts. A burst is never kept over a start of the app. **Remove** on the same page takes the helper away.

Running as your user, another program can ask the helper too. The most it can do is set the fans within the limits of the
hardware and run the three fixed tools.

## Devices in Orbit

Once a minute the app tells Orbit Link the processor temperature, fan speed, memory pressure and how much the last scan found.
Orbit Link sends them with its own readings, and **Devices** shows them. Agents see them through the `devices` tool. Nothing can
be changed from there. This needs a new Orbit Link (the one inside the app is enough).

## What was tried on a real Mac

On a 13-inch MacBook Pro M1: the probe (one fan, 1199 to 7199 rpm) and the fan on manual and back to auto. Full burst, the
presets and the cleaner have not been confirmed there. The probe lists no graphics sensor on that Mac while the graphics sleeps.

```sh
"/Applications/Orbit.app/Contents/MacOS/orbit-helper" probe   # only reads, no password
```

The app is not signed by Apple. Full Disk Access and Accessibility may have to be given again after an update.

## Not built

A weekly card in Today, holding back agent runs on a hot or full Mac (it only warns), a fan rule per app, leftovers of apps that
were deleted earlier, similar photos, a scheduled scan and a disk report for the VPS.
