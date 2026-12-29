# Orbit Care

Monitor, cleaner and fan control for a Mac, inside [Orbit Desktop](DESKTOP.md). The work is in `desktop/care/` (crate
`orbit-care`); Orbit Desktop 0.3 shows it. Windows gets none of these pages.

![The Mac tab of the popover](screenshots/care-popover.png)

## What it does

| Module | What |
|---|---|
| `monitor` | Processor, memory and pressure, network, disk, battery, temperature and fans. A tab in the popover, the page **Mac** with 24 hours of history and the heaviest apps, and live values in the status bar (text, compact or graph; `auto` shows the one thing that matters now). Warnings for a full disk (under 10 GB), critical memory pressure, battery health under 80% and a fan the helper took back. |
| `care` | **Cleaner** (caches, logs, old installers, Trash, browser caches, Xcode, package managers, resting `node_modules` and `target`, finished git worktrees), **Files** (large, doubles, a map of one folder), **Apps** (uninstall with leftovers), **Tools** (free memory, flush DNS, rebuild Spotlight, Homebrew and Docker cleanup, speed test, traffic per app, startup items). |
| `fans` | Auto (macOS), manual, full burst, quiet, balanced, cool and an own curve. Optional rules while an agent works or on battery. Keys on the Touch Bar. |

Each module can be turned off under General, and then its commands are refused.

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

## Not tried on a real Mac

Everything here builds and is tested without one; CI runs the readings on a Mac runner, which has no fans. Before you rely on it:

1. Install the build and open **Mac**. Compare the values with Activity Monitor.
2. Before installing the helper, see what it finds. This only reads and needs no password:
   `"/Applications/Orbit.app/Contents/MacOS/orbit-helper" probe`
3. Install it from **Fan**, try manual at a middle speed, then **Auto**, and listen that the fan goes back.
4. Scan in **Cleaner** and read the list before the first clean.

The app is not signed by Apple. Full Disk Access and Accessibility may have to be given again after an update.

## Not built

A weekly card in Today, holding back agent runs on a hot or full Mac (it only warns), a fan rule per app, leftovers of apps that
were deleted earlier, similar photos, a scheduled scan, a Windows cleaner and a disk report for the VPS.
