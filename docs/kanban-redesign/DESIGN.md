# Kanban redesign: agent mission control

Status: proposal, not implemented. Companion: [PLAN.md](PLAN.md).
Design rules: [docs/DESIGN.md](../DESIGN.md). Skills used: `emil-design-eng`, `ui-ux-pro-max`.

## 1. What the audit found

The design starts from what the code does today (`main` at `c154d1e`).

| Area | Today | Consequence |
| --- | --- | --- |
| Model | `cards` hold the task and the target (harness, model, computer, folder). `runs` hold one attempt each. `card_events` hold column moves. Harness output lives in the computer's Durable Object, not D1 | A good base. Runs already exist; history does not |
| Card tile | Shows `card.harness` and `card.model`, the target of the next run | A card can say DeepSeek Harness while the finished run was Antigravity |
| Detail | A side panel with Run, Task and Activity tabs | Too narrow to review a diff |
| History | Activity lists moves and comments, the last 100. Output is one scrolling log of text and one-line tool calls | No phases, durations, milestones or comparison between runs |
| Changes | One diff per card against where the card started, cumulative over its runs, cut at 512 KB; a file shows 1,500 lines | What one run changed can not be told apart |
| Approve | Commit on the card's branch, optionally with some files left out, optionally push. A GitHub compare link | No hunk selection, no merge, no apply |
| Left-out files | `keep` resets them and then removes the worktree with `--force` | **Unticked changes are destroyed**, also from disk. The dialog says they "cannot be brought back" |
| Request changes | Comment text plus quoted lines, then a new run | No structure; a comment quotes code |
| Workspaces | One worktree and branch `sy/<card>` per card. A second run works in the same tree | A retry starts from the leftovers of the run before it |
| Stuck runs | orbit-link notes "quiet" at half the idle limit and ends the run at 15 minutes. The board shows nothing | A stuck run looks like a working one |
| Live updates | Progress is written to D1 every 8 s at most and moves the global revision, so every open tab reads everything again | The main D1 risk once runs are frequent (PLAN, D1 budget) |

### The "0 files" bug

An Antigravity run ended as done, its log showed an edit, and Changes said "0 files". Two faults were found in the
code; neither is confirmed as the cause of that run yet (PLAN, Phase 0).

1. **orbit-link starts `agy` without `--add-dir`** (`internal/link/harness.go`, `arguments`). Public reports say print
   mode then does not use the working folder as its workspace and can soft-deny writes while still reporting success
   ([agy-staff#9](https://github.com/keli-wen/agy-staff/issues/9),
   [agy-headless notes](https://github.com/AZagatti/azagatti-skills/blob/main/skills/agy-headless/SKILL.md)).
2. **The diff parser expects `a/` and `b/`** (`web/src/rundiff.ts`), and orbit-link does not set them. With
   `diff.mnemonicprefix` or `diff.noprefix` in any git config, the text is there and no file is found: exactly
   "Changes 0 files". The header change is reproduced with plain git. Another card's diff parsed that day, so a global
   setting is unlikely; a per-repository one is possible.

Antigravity currently answers 403 for the owner's account (terms of service), so a live reproduction is not possible
until that is resolved.

## 2. Principles

1. **Review first.** The fastest path in the product is: open the next thing that waits, judge it, decide, move on.
   Monitoring is the same data at lower resolution.
2. **A run is a fact, a task is a plan.** Run identity (harness, model, effort, computer, folder, branch, base commit)
   is frozen when the run starts and is what every past-tense label shows. The card's target appears only next to
   actions, as "Next run".
3. **Nothing reviewed is destroyed.** Every decision has a way back until its retention ends.
4. **Say what is not known.** No plan means no percentage. No cost from a harness means "—". A computer that is away
   means stale, with the time.
5. **Office code stays on its computer.** For a folder marked `office: local`, Orbit keeps states, counts and file
   names. Lines, logs and comments are read and written on that computer only.

## 3. Information architecture

```
Work
├─ Needs you     /kanban/needs        default when something waits
├─ Boards        /kanban              columns × project swimlanes
├─ Timeline      /kanban/timeline     one row per task
├─ Runs          /kanban/runs         kept: flat history and the flow chart
├─ Workspaces    /kanban/workspaces   folders, worktrees, merge queue
└─ Harness, T3 Code (unchanged)

Task             /kanban/task/:id[/:tab][?run=r_…]   a full page
```

The side panel stays as a **peek** (summary and the primary action). `Enter` opens the page; old `?c=` links open the
peek with a link to the page.

**Project** means the workspace (the repository folder) a task runs in. Tasks without one share a "No project" lane.

## 4. Board

Six columns, derived from the eight stored statuses. MCP tools and rules keep the stored ones.

| Column | Holds | Note |
| --- | --- | --- |
| Backlog | `backlog` | |
| Ready | `todo`, `blocked` | Blocked shows a lock and what it needs |
| Running | `in_progress` | Queued and waiting-for-computer are words on the card |
| Needs review | `review` | |
| Needs input | `waiting_input`, and running cards with an open permission ask | Question or Allow button on the card |
| Done / Failed | `done`, `failed` | Two groups, newest first, paged |

```
[search /] [harness ▾] [status ▾] [project ▾] [Needs you 3]            ● vps  ● mac 2 running
                 Backlog   Ready   Running   Needs review  Needs input  Done/Failed
▾ orbit (4)      ▢         ▢       ▣         ▣             ▣            ▢▢
▸ notes (2)                                                              (folded: 1 running)
```

Card anatomy, top to bottom:

```
orbit · mac                                     ⚑ High
Button loading state without layout shift          ← title, 2 lines
● Claude Code · Haiku                              ← the run's identity; the target if never run
orbit/c_ab12/3 · from 9f31c2a                      ← branch, base commit (mono)
▮▮▮▯▯ step 3/5                      4m12s · 8s ago ← elapsed, last heartbeat
+23 −2 · 1 file   ✓ checks   ⚠ 2 risks
```

- **Stuck**: no output for 5 minutes (setting) shows `⚠ Quiet 7m` in amber with a Stop button. The watchdog still ends
  the run at its own limit. **Offline** is different: grey, "mac away since 14:02", and no stuck badge.
- A card shows only the rows that hold for its state: no diff counts while queued, no heartbeat once ended.
- Drag stays, with the existing Move menu as the non-drag way (WCAG 2.2, dragging movements).
- Phone: one column at a time with a segmented column switcher; lanes become section headers.

## 5. Needs you

One list of everything blocked on the owner, ordered by how long it has waited. Item kinds: permission ask,
question, review, merge conflict, failed run, stuck run.

```
┌ Needs you (4) ───────────────┬──────────────────────────────────────────────┐
│ ▸ Review  Button loading  2h │ Button loading state…            run 3 of 3  │
│   Ask     Deploy script   4m │ Claude Code · Haiku · mac · 6m · +23 −2      │
│   Question Cron window    1h │ Summary… / Risks… / Checks ✓                 │
│   Conflict Theme tokens   1d │ [diff of the first file]                     │
│                              │ [A] Approve  [R] Request changes  [↵] Open   │
└──────────────────────────────┴──────────────────────────────────────────────┘
```

Deciding selects the next item. A permission ask is decided right here (once, for this run, deny), showing the whole
command. Phone: the list, then the item full screen with a sticky action bar.

## 6. Task page

Header: title, state, run picker (`Run 3 · Claude Code · done · 14:02`), and the one primary action for the state.
Tabs keep their scroll and selection; the URL carries tab and run.

| Tab | Content |
| --- | --- |
| Overview | Description, acceptance criteria as a checklist the reviewer ticks, the run's plan with states, risk summary, run history table (harness, result, duration, ±lines, cost) |
| Timeline | Per run, newest first: phases with durations (queued, setup, work, checks, waiting for review), milestones, plan steps, tool calls grouped ("Read 12 files", "Edited 3", "Ran 2 commands") that expand, then "Load earlier" |
| Changes | §7 |
| Checks | Each command with passed/failed, duration, and its log tail; failed ones open |
| Artifacts | Screenshots and outputs the run left, the compare or PR link |
| Workspace | Branch, base commit, head, dirty state, how far the base has moved, open here / terminal, clean up |

## 7. Changes and approval

```
Files (7)         7 selected  │ src/ui/button.tsx   +18 −2        [Unified|Split]
▾ src/ui                      │ ┌ hunk 1 ─────────────── [✓] [comment] ┐
  ☑ button.tsx     +18 −2  ●  │ │ …highlighted lines…                  │
  ☐ theme.css       +5 −0     │ └──────────────────────────────────────┘
▸ generated (2) collapsed     │ ⚠ Deleted test: button.test.tsx
⚠ package.json  new dependency│
```

- **Tree** with per-file and per-folder checkboxes (tri-state), counts, a viewed dot and risk marks. Lockfiles, built
  output, files marked `linguist-generated` and files over 500 changed lines start collapsed.
- **Selection** is per hunk. A file box selects all its hunks. Binary files, renames and mode changes are whole-file.
- **Comments** attach to a line or a hunk, with a reason: bug, missing case, wrong approach, style, test, other.
- **Request changes** opens a sheet: reasons (multi-select), a note, the collected comments, and the next run's target
  (prefilled with this run's). The next run receives them as a structured block with `path:line`.
- **Risk summary**, rule-based and computed on the computer: sensitive paths, migrations, new dependencies, deleted or
  failing tests, checks not run, files outside the expected folder, edits with no captured change.
- **Snapshot**: the page reviews one fixed state, identified by a hash. If the worktree has moved, deciding is refused
  and the page says what changed.

Final actions, in one menu with one primary:

| Action | Does | Touches the main checkout |
| --- | --- | --- |
| Keep on branch | Commit the selection on the run's branch (today's approve) | No |
| Create PR | Commit, push, open the compare page | No |
| Merge | Put it in the merge queue for the base branch | No, unless that branch is checked out: then only as Apply |
| Apply to main workspace | Fast-forward the checked-out branch | Yes. Only when it is clean; otherwise refused with the reason |
| Discard run | Remove the worktree; the changes stay recoverable for 30 days | No |

Unselected hunks are never thrown away: they are saved as `refs/orbit/left/<task>/<run>` and listed under Workspace
with "Bring back". Approve, merge, apply, push and discard need the passkey, as approve does today.

**Office folders.** The page reads the tree, hunks, checks and log from orbit-link on `127.0.0.1`, so review works
only in a browser on that computer. Comments are saved there and added to the next prompt by orbit-link. Elsewhere the
page shows states, file names and counts, and says where to review.

## 8. Timeline

Takes the layout and keyboard model of the reference
([Project Timeline](https://21st.dev/@infiniterraetincelle/components/project-timeline): rows, bars with progress,
owner chips, today marker, diamonds, detail panel), rebuilt with Orbit tokens; the original needs Tailwind and
`motion`, which Orbit does not use.

```
                 [Hours | Days | Weeks]  [Now]  [filters]
                      12:00        13:00        14:00  ┆now
orbit
 Button loading  ● CC      ▮▯◇      ▮▮▮◇◆                        │ detail panel
 Cron window     ● DSH                          ▮▮▯▯▸           │ range, duration,
 Typo (38 s)     ● CC    ▏◇                                      │ completion, status
```

- A row is a task. Its bar spans first run start to last run end (or now). Each run is a segment; gaps (waiting on the
  owner) are a thin line, which makes review latency visible.
- **Progress** fill = the active run's plan, completed/total. Without a plan the segment is hatched and says
  "no plan", never a number.
- **Zoom**: hours (1 h = 120 px), days, weeks. A segment is never narrower than 6 px and has a 40 px hit area; a short
  run shows its duration as text. "Fit" frames the selection.
- **Milestones**: ◇ run finished, ◆ entered review, ✔ approved, ⑂ merged, each a shape with a tooltip, not only a
  colour.
- Phone: no chart; a list grouped by day with the same detail panel.
- Rows are virtualised; the range loads by cursor. A list view of the same data is one toggle away for screen readers.

## 9. States

| State | What the page shows |
| --- | --- |
| Loading | Skeleton in the shape of the content; the header stays |
| Empty board | "No tasks yet" with New task. Filtered to nothing is a different message with Clear |
| Needs you empty | "Nothing waits for you", with the number running |
| Running | Live plan, current tool, heartbeat age |
| Waiting | The question or the ask with its buttons, above everything else |
| Stuck | Amber, how long, Stop, and Open terminal |
| Offline / stale | Last known values, greyed, with time and computer; actions that need it are disabled with the reason |
| Error | Plain sentence and Retry; codes go to the Log |
| Nothing captured | "The run reported edits but the folder has no changes" with Open here. Never a bare "0 files" |
| Diff too large | Summary and tree from counts; files load one at a time |
| Expired | "Output removed after 90 days"; summary, counts and milestones remain |
| Older orbit-link | The new controls are hidden and a line says which computer to update |

## 10. Keyboard

| Keys | Action |
| --- | --- |
| `J` / `K` | Next / previous item or card |
| `Enter` / `Esc` | Open / close or back |
| `G` then `N`, `B`, `T` | Needs you, Boards, Timeline |
| `1`–`6` on a task | Tabs |
| `[` / `]` | Previous / next file in Changes; previous / next milestone in Timeline |
| `N` / `P` | Next / previous hunk |
| `X` / `Shift+X` | Select hunk / file |
| `V` | Mark file viewed, go to next |
| `C` | Comment on the hunk (on a board: new task, as today) |
| `A` | Approve (opens the confirm; then passkey) |
| `R` | Request changes |
| `U` | Unified / split |
| `+` / `-`, `.` | Timeline zoom, jump to now |
| `?` | All shortcuts |

Keys are off while typing or when a dialog is open. Keyboard actions do not animate.

## 11. Fit with Orbit

- Tokens, components and icons from `web/src/theme.css` and `web/src/ui/`; no native controls (the lint test holds).
- Status uses colour with a word or shape. Harness colours use the existing `--agent-*` tokens with the name.
- One surface level: lanes and lists use dividers, not cards inside cards.
- Motion 120–200 ms, transform and opacity, none on live number updates; `prefers-reduced-motion` respected.
- Live changes are announced once per task in one polite region ("Button loading needs review"), not per tick.
- Every string in `kanban.en.ts` and `kanban.id.ts`; English default, Indonesian in Settings. The API returns codes.
- Every panel that shows computer data names the computer and the last sync.
- New code is lazy: initial JavaScript is 185.8 of 200 KB gzip today, so nothing new goes into it. The diff
  highlighter is its own chunk with a target of 40 KB gzip, chosen after measuring the candidates.
