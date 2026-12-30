# Orbit Desktop: compact dropdown, menu bar and notifications

Status: **built in desktop 0.7.0**, all four phases, after the owner's yes on 2026-12-30. How it works now is in
[DESKTOP.md](../DESKTOP.md) and [CARE.md](../CARE.md). Left out: suggestion 8 (a longer `REREAD` in the Worker), because the rows it
would save are not measured and Orbit would call older data live. The mockups use made-up data. Sources are in [`src/`](src/).

## 1. Audit

What exists today (desktop 0.6.0, Tauri 2: `desktop/src-tauri/` in Rust, `desktop/src/` in React):

| Area | How it works |
| --- | --- |
| Dropdown | A 384 pt webview window under the tray icon (`windows.rs`), as tall as its content, at most 720 pt. Destroyed 60 s after it closes. Tabs Mac, Today, Hub (`Popover.tsx`; the Mac tab is `care.tsx`) |
| Data | `orbit-link` socket `desk.sock` → Worker `desk.ts`. `state` returns Today (items, today's meetings with join link), Hub (needs, devices, apps), approvals, agent questions and runs. Computer values are read locally (`care` crate) |
| Cadence | `state` every 60 s, every 15 s while the dropdown is open, on the existing `rev` marker |
| Settings | `settings.json` on the computer (`settings.rs`); kept data is encrypted in `kept.bin` |
| Notifications | `UNUserNotificationCenter` with up to three buttons (`mac_notify.rs`). Kinds: meeting (fixed 10 min), approval, question, urgent problem, run ended, focus timer, link.json change, app update, rules, computer warnings. **One switch for all of them** (module `notify`) |
| Status bar | Icon, or chosen values (CPU, RAM, network, temperature, fan, disk, power) as one line, two-row columns or with a graph; "only what matters now"; optional icon; 1/2/5 s. Set on the This Mac page. **No preview** |
| Confirmation | Touch ID or Windows Hello to show titles after a break, to apply a `link.json` change and to send the setup to another computer. The app has **no passkey prompt**: passkeys are asked in Orbit in the browser |
| Already there | Launch at login, update check, global hotkeys, command bar, capture, exit node switch, focus timer, deny approvals, answer questions, Touch Bar |

Problems found:

- The Mac tab is 668 pt with mock data (about 657 pt in the owner's screenshot), so it nearly fills a 13" screen. Temperature and fan are shown twice.
- With values in the status bar the icon goes away, and "needs you" or the meeting countdown move into the tooltip (`tray.rs`, `bare`).
- Notifications only fire while Orbit is reachable (`notes.rs`), so a meeting that was already read is not announced offline.
- `state` answers "same" only for 60 s, and the app looks every 60 s. So an idle computer most likely rebuilds the whole state about once a minute (about 1,440 times a day). The D1 rows this costs are **not measured**.

## 2. Principles

1. One glance: a value, its state and its one action on the same line.
2. Every control does what its label says. Nothing pretends to free memory.
3. No new read loops and no new Worker requests. Lead times, snooze and quiet hours are computed on the computer from data it already has.
4. The design system stays: tokens from `web/src/tokens.css`, spacing 4/8/12, one surface level, both themes, English default with Indonesian.
5. Gates stay. A yes to an agent is never given from the app.

## 3. Dropdown

![Now and proposed](dropdown.png)

Mac tab: **668 → 365 pt** (45% shorter), measured from the mockup at 384 pt width.

| Part | Now | Proposed |
| --- | --- | --- |
| Header | 56 | 44 |
| Processor, temperature, fan, memory, network | 213 | 98 (processor and memory only) |
| Disk | 130 | 77, Scan and Details as 28 pt round buttons beside the value |
| Fan control | 182 | 87, one segmented row with rpm and temperature in the title line (+28 for Manual) |
| Network | in the grid | 28 pt line |
| Footer | 44 | 32 |

- Padding and gaps 8 pt, tiles 8/12 pt, radius 12, values 16 px, labels 12 px.
- Fan: Auto, Quiet, Balanced, Cool, Max, Manual. Manual opens a slider. "⋯" opens the fan page. Without the helper, choosing a mode still opens that page. Check the Indonesian labels fit; if not, Balanced gets a shorter word.
- Today and Hub use the same spacing (header, footer and section padding 12 → 8). Their content does not change.
- Buttons keep hover, focus and press states; each round button has a label and a tooltip.

### Free RAM, honestly

`purge` only empties the disk cache. Its manual page says it [does not affect memory that apps have allocated](https://www.unix.com/man-page/osx/8/purge/), and it needs root. It would not lower the memory pressure that the card warns about, and the next file reads get slower.

So **Free RAM** opens a short list under the card: the three apps that use most memory, each with **Quit** (the existing `care_quit`, which asks the app politely, so unsaved work still asks). After a quit, the card shows the new value. No "4 GB freed" figure that Orbit cannot prove.

Not recommended: a "Flush file cache" button through the fan helper. It adds a root command and a new administrator install for little effect.

## 4. Settings

New pages **Menu bar** (moves out of This Mac) and **Notifications**, and a **Privacy and prompts** section in General.

![Menu bar settings](settings-menubar.png)
![Notification settings](settings-notifications.png)
![Privacy and prompts](settings-privacy.png)

Model (new fields with defaults, so an old `settings.json` still loads):

```text
bar_style     text | compact | graph | stacked            (+ stacked)
bar           unchanged list; stacked uses the first two: top, bottom
bar_needs     bool = true      dot when an approval or question waits
bar_meeting   bool = true      countdown takes over before a meeting
notify.delivery   cards | system = cards
notify.off        [meeting, approval, ask, run, alert, renewal, focus, computer, app] = []
notify.meeting_lead   1 | 5 | 10 | 15 minutes = 10
notify.quiet          { on: true, from: 22, to: 7, meetings: false }
notify.names          bool = true
notify.sound          bool = false
```

Migration: a module `notify` that is off stays off.

**Passkey prompt on/off.** I read this as the prompt the app itself shows: Touch ID for titles after a break. It becomes a visible switch (today it hides under "Never" in a menu), and turning it **off asks for Touch ID**. The two other Touch ID checks stay always on. Orbit's passkey prompts stay where they are, under Settings > Security > Passkey locks (with lockdown); the app links there and adds no second system.

## 5. Notifications

![Cards](notifications.png)

### Kinds and sources

| Kind | Source (already in the app) | Actions | Leaves |
| --- | --- | --- | --- |
| Meeting | `today.events` | Join, Snooze 5 min, Dismiss | 5 min after the start |
| Approval | `approvals` | Review, Deny | when it expires or is answered |
| Question | `agents.asks` | up to 3 offered answers, Open | 12 s, stays in Hub |
| Run ended | `agents.ended` | Review, Open here | 8 s |
| Orbit alert | `hub.needs`, urgent | Open, Later (existing `snooze`) | 12 s |
| Renewal | `hub.needs` with module `renewal` (the app has to start reading `module`) | Open, Dismiss | 8 s |
| Focus, computer, app | local | as today | 8 s |

- **Lead time**: a local timer on the 10 s tick, so any lead works without a request. Only meetings of today are known (all-day and free ones are left out by the Worker). Kept meetings still fire offline, with "calendar read at 09:12" on the card.
- **Snooze**: 5 minutes, or until 1 minute before the start if that is sooner. Kept in `kept.bin`.
- Renewal notice days are Orbit's own settings; the app does not duplicate them.

### Card behaviour

- 344 pt wide, drops under the menu bar icon (above the tray on Windows later), 180 ms, no movement with reduced motion. It never takes the keyboard focus.
- Stack: three cards, then "2 more · Show in Orbit". Order: approval, meeting, question, alert, the rest.
- The timer pauses while the pointer is over a card. A card that leaves by itself is still in Hub or Today.
- Titles hidden or "Names on cards" off: the plain title, no names, only **Show**.
- One window for the whole stack, destroyed when empty.

### Quiet hours and Focus

A window of our own is **not** silenced by macOS Focus. Apple's API for reading Focus [appears to need an entitlement for communication apps](https://developer.apple.com/forums/thread/856012), which this unsigned app does not have. The other way is reading an [undocumented file with Full Disk Access](https://gist.github.com/drewkerr/0f2b61ce34e2b9e3ce0ec6a92ab05c18), which can miss a Focus set from a phone and can change with any macOS.

Proposed, fail-safe:

1. Orbit cards only while the Focus file can be read and parsed (Full Disk Access, which the cleaner already asks for).
2. Otherwise macOS notifications, which respect Focus by themselves. The settings page says which one is in use.
3. Quiet hours apply to both. What waited comes as one summary. Meetings break through only if switched on.

The app is not signed by Apple, so Full Disk Access will probably have to be given again after each update (that already happens with Accessibility).

## 6. Menu bar variants

![Variants](menubar-variants.png)

- New **stacked** style: `R  80%` over `C  67%`, padded to a fixed width. 9 pt monospaced in a 24 pt bar, the code path of today's two-row style.
- Widths are estimates from the mockup font (Geist Mono, not SF Mono), with padding.
- The preview in Settings is drawn from the same Rust function that draws the real item, so both always show the same text.
- A dot: monochrome in the icon (as today), amber when it sits beside values.

## 7. Gaps and suggestions

Value and effort: H, M, L.

| # | Suggestion | Value | Effort | When |
| --- | --- | --- | --- | --- |
| 1 | Per-kind notification switches, lead time, snooze, quiet hours (macOS delivery) | H | M | **v1** |
| 2 | Compact dropdown with Free RAM and the fan row | H | M | **v1** |
| 3 | Stacked style, needs-you dot beside values, preview | H | M | **v1** |
| 4 | "Pause notifications for 1 hour" in the icon menu | H | L | **v1** |
| 5 | Needs-you line on top of every tab (today only on Hub) | H | L | **v1** |
| 6 | Keys in the dropdown: ⌘1/2/3 tabs, ⌘N card, ⌘, settings | M | L | **v1** |
| 7 | Test on the real MacBook and measure idle and card memory | H | L | **v1** |
| 8 | Lighter idle reads: keep "same" valid for 5 min while `rev` is unchanged (Worker), count minutes locally | M | M | **v1**, after measuring D1 rows |
| 9 | Orbit cards from the menu bar | H | H | **v1.1** |
| 10 | Morning nudge ("start with: …") from Today | M | L | later, off by default |
| 11 | Devices: open a device or its terminal in Orbit from Hub | M | L | later |
| 12 | GlazeClip: an "Open GlazeClip" entry only. Its vault is never read | L | L | later |
| 13 | Apple signing, so permissions survive updates (yearly fee) | M | M | later |
| 14 | Beta update channel | L | M | not now |

PC power and SSH stay in the browser behind their passkey locks.

## 8. Phases

Each is one PR with a new desktop version, EN and ID words, tests and before/after screenshots. Nothing merges without the owner's yes.

| Phase | Content | Done when |
| --- | --- | --- |
| 1 (0.7.0) | Compact dropdown, Free RAM list, fan row, keys, needs-you line | Mac tab ≤ 380 pt without scrolling; no setting lost; `pnpm test`, `cargo test` pass |
| 2 (0.8.0) | Menu bar page, stacked style, dot, preview | Preview equals the real item for every style (test on one function); no width change while values move |
| 3 (0.9.0) | Notification settings, lead, snooze, quiet hours, pause; macOS delivery | Each kind has an off test; quiet hours and snooze tested with a set clock; no new request type |
| 4 (0.10.0) | Orbit cards, Focus check, fallback | On the real MacBook: no focus stolen, silent during Focus, over full screen apps, memory measured and back to idle after the last card |

Phase 3 comes before cards on purpose: it gives the switches and reminders without the risky part.

## 9. Risks and open questions

Risks:

- Nothing here has run on a real Mac. Menu bar widths, card focus behaviour and memory are unverified. A window that can be clicked without activating the app may need an `NSPanel`.
- A card is a webview, so it costs memory while it shows. The budget for the whole app stays under 80 MB idle.
- A card can appear during screen sharing. "Names on cards" is the guard; sharing is not detected.
- If Orbit's browser notifications are on for the same computer, a meeting arrives twice (as today).
- The status bar and cards are a Mac design. Windows gets the compact dropdown and the switches.

Three questions, each with my default:

1. **Delivery:** Orbit cards only when Focus can be read, else macOS notifications? Default: **yes**.
2. **Free RAM:** the list with Quit, and no `purge`? Default: **yes**.
3. **Passkey prompt:** the switch is for Touch ID after a break, and passkey locks stay in Orbit? Default: **yes**.
